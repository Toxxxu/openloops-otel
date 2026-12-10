import { context, diag, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { MongoRepository } from 'nanosaas/db'
import { AGENT_ERROR_CODES, type Agent } from 'openloops/core'
import { Guard } from 'openloops/guardrails'
import { LLMCallStatus } from 'openloops/llmcalls'
import { Tool } from 'openloops/tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTelemetry, type TelemetryOptions } from '../src/index.js'
import { createActor, createAgent, MODEL, reply, saveModelCall } from './support/agent.js'
import { MemoryMongo } from './support/memory-mongo.js'
import { createOtel, millis } from './support/otel.js'

const ROOT = 'invoke_agent support-agent'
const CHAT = 'chat claude-haiku-5-5'

const lookupTool = new Tool({
    name: 'find_order',
    description: 'Finds an order',
    destructive: false,
    parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'What to look for' } },
        required: ['query'],
    },
    handler: ({ query }: { query: string }) => {
        if (query === 'broken') throw new Error('payment service timeout')
        return Promise.resolve({ data: { total: 42 } })
    },
})

function replyingAgent(text?: string): Agent {
    return createAgent((ctx, harness) => {
        reply(ctx, harness, text)
        return Promise.resolve()
    })
}

function toolAgent(args: Record<string, unknown>): Agent {
    return createAgent(
        async (ctx, harness) => {
            const task = ctx.chat.createTask('find the order')
            await harness.runAction(task.addAction({ name: 'find_order', args }))
            reply(ctx, harness)
        },
        { tools: [lookupTool] },
    )
}

describe('createTelemetry', () => {
    let otel: ReturnType<typeof createOtel>
    const actor = createActor()

    const setup = (options: Partial<TelemetryOptions> = {}) =>
        createTelemetry({
            agentName: 'support-agent',
            tracerProvider: otel.tracerProvider,
            meterProvider: otel.meterProvider,
            ...options,
        })
    const params = (message = 'hi', chatId?: string) => ({
        input: { message, ...(chatId && { chatId }) },
        options: MODEL,
        actor,
    })

    beforeEach(() => {
        context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
        new MemoryMongo().install()
        otel = createOtel()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        context.disable()
    })

    it('returns the result of the agent and describes the run', async () => {
        const result = await setup().run(
            createAgent(async (ctx, harness) => {
                await saveModelCall(ctx)
                await saveModelCall(ctx)
                reply(ctx, harness, 'hello')
            }),
            params(),
        )
        const root = otel.span(ROOT)

        expect(result.error).toBeUndefined()
        expect(result.data?.lastAnswer).toBe('hello')
        expect(root.kind).toBe(SpanKind.INTERNAL)
        expect(root.status.code).toBe(SpanStatusCode.UNSET)
        expect(root.attributes).toEqual({
            'gen_ai.operation.name': 'invoke_agent',
            'gen_ai.agent.name': 'support-agent',
            'gen_ai.conversation.id': String(result.data?._id),
            'openloops.chat.status': 'idle',
            'openloops.usage.cost_usd': 0.004,
        })
    })

    it('creates a child span for each model call', async () => {
        await setup().run(
            createAgent(async (ctx, harness) => {
                await saveModelCall(ctx)
                reply(ctx, harness)
            }),
            params(),
        )
        const chat = otel.span(CHAT)

        expect(chat.kind).toBe(SpanKind.CLIENT)
        expect(chat.parentSpanContext?.spanId).toBe(otel.span(ROOT).spanContext().spanId)
        expect(millis(chat.endTime) - millis(chat.startTime)).toBe(40)
        expect(chat.attributes).toEqual({
            'gen_ai.operation.name': 'chat',
            'gen_ai.provider.name': 'anthropic',
            'gen_ai.request.model': 'claude-haiku-5-5',
            'gen_ai.response.id': 'msg_1',
            'gen_ai.response.finish_reasons': ['stop'],
            'gen_ai.usage.input_tokens': 160,
            'gen_ai.usage.output_tokens': 20,
            'gen_ai.usage.cache_read.input_tokens': 50,
            'gen_ai.usage.cache_write.input_tokens': 10,
            'openloops.usage.cost_usd': 0.002,
            'openloops.call.origin': 'reasoning_engine',
        })
    })

    it('records the model calls of a run that fails before it replies', async () => {
        const result = await setup().run(
            createAgent(async (ctx) => {
                await saveModelCall(ctx, {
                    status: LLMCallStatus.FAILED,
                    error: '429 too many requests',
                })
                throw new Error('node exploded')
            }),
            params(),
        )
        const root = otel.span(ROOT)
        const chat = otel.span(CHAT)

        expect(result.error).toBe('node exploded')
        expect(root.status).toEqual({ code: SpanStatusCode.ERROR, message: 'node exploded' })
        expect(root.attributes['error.type']).toBe(AGENT_ERROR_CODES.RUN_FAILED)
        expect(chat.status).toEqual({
            code: SpanStatusCode.ERROR,
            message: '429 too many requests',
        })
    })

    it('marks a run that reaches the iteration limit as failed', async () => {
        const agent = createAgent(() => Promise.resolve(), { maxIterations: 2 })
        const result = await setup().run(agent, params())
        const root = otel.span(ROOT)

        expect(result.error).toBeUndefined()
        expect(root.status.code).toBe(SpanStatusCode.ERROR)
        expect(root.attributes['error.type']).toBe(AGENT_ERROR_CODES.MAX_ITERATIONS_REACHED)
    })

    it('records tool calls without their content by default', async () => {
        await setup().run(toolAgent({ query: 'shoes' }), params())
        const tool = otel.span('execute_tool find_order')

        expect(tool.parentSpanContext?.spanId).toBe(otel.span(ROOT).spanContext().spanId)
        expect(tool.status.code).toBe(SpanStatusCode.UNSET)
        expect(tool.attributes).toEqual({
            'gen_ai.operation.name': 'execute_tool',
            'gen_ai.tool.name': 'find_order',
        })
    })

    it('records tool arguments and results when captureContent is on', async () => {
        await setup({ captureContent: true }).run(toolAgent({ query: 'shoes' }), params())

        expect(otel.span('execute_tool find_order').attributes).toMatchObject({
            'gen_ai.tool.call.arguments': '{"query":"shoes"}',
            'gen_ai.tool.call.result': '{"total":42}',
        })
    })

    it('marks a tool that throws as failed', async () => {
        await setup().run(toolAgent({ query: 'broken' }), params())
        const tool = otel.span('execute_tool find_order')

        expect(tool.attributes['error.type']).toBe('tool_failed')
        expect(tool.status.code).toBe(SpanStatusCode.ERROR)
        expect(tool.status.message).toContain('payment service timeout')
    })

    it('hides the reason of a rejected tool call unless captureContent is on', async () => {
        await setup().run(toolAgent({}), params())
        const hidden = otel.span('execute_tool find_order')
        otel = createOtel()
        await setup({ captureContent: true }).run(toolAgent({}), params())
        const shown = otel.span('execute_tool find_order')

        expect(hidden.attributes['error.type']).toBe('tool_rejected')
        expect(hidden.status).toEqual({ code: SpanStatusCode.ERROR })
        expect(shown.status.message).toContain('Invalid arguments')
    })

    it('reports only the calls of the current run when an agent and a chat are reused', async () => {
        const telemetry = setup()
        const agent = createAgent(async (ctx, harness) => {
            await saveModelCall(ctx)
            reply(ctx, harness)
        })
        const first = await telemetry.run(agent, params())
        await telemetry.run(agent, params('again', String(first.data?._id)))

        const roots = otel.spans().filter((span) => span.name === ROOT)
        const parents = otel
            .spans()
            .filter((span) => span.name === CHAT)
            .map((span) => span.parentSpanContext?.spanId)

        expect(parents).toEqual(roots.map((root) => root.spanContext().spanId))
        expect(new Set(parents).size).toBe(2)
    })

    it('keeps concurrent runs of different agents apart', async () => {
        const telemetry = setup()
        const run = (calls: number) =>
            telemetry.run(
                createAgent(async (ctx, harness) => {
                    for (let index = 0; index < calls; index++) await saveModelCall(ctx)
                    reply(ctx, harness)
                }),
                { ...params(), actor: createActor() },
            )
        const results = await Promise.all([run(1), run(2), run(3)])

        const callsPerRun = results.map((result) => {
            const root = otel
                .spans()
                .find(
                    (span) =>
                        span.attributes['gen_ai.conversation.id'] === String(result.data?._id),
                )
            return otel
                .spans()
                .filter((span) => span.parentSpanContext?.spanId === root?.spanContext().spanId)
                .length
        })

        expect(callsPerRun).toEqual([1, 2, 3])
    })

    it('makes the run span active, so spans created by tools nest under it', async () => {
        await setup().run(
            createAgent((ctx, harness) => {
                trace.getActiveSpan()?.setAttribute('seen', true)
                reply(ctx, harness)
                return Promise.resolve()
            }),
            params(),
        )

        expect(otel.span(ROOT).attributes.seen).toBe(true)
    })

    it('records the model calls of a guard that blocks, without marking the run as failed', async () => {
        const moderation = new Guard({
            name: 'moderation',
            type: 'input',
            reply: 'Not allowed.',
            handler: async ({ skillParams, actor }) => {
                await saveModelCall({ answerId: skillParams.answerId, skillParams, actor })
                return { passed: false }
            },
        })
        const agent = createAgent(() => Promise.resolve(), { guards: [moderation] })
        const result = await setup().run(agent, params())

        expect(result.data?.messages?.at(-1)?.content).toContain('Not allowed.')
        expect(otel.span(CHAT).attributes['openloops.usage.cost_usd']).toBe(0.002)
        expect(otel.span(ROOT).status.code).toBe(SpanStatusCode.UNSET)
    })

    it('adds custom attributes without letting them replace its own', async () => {
        const attributes = ({ actor }: { actor: { userId?: string } }) => ({
            'app.user.id': actor.userId,
            'gen_ai.agent.name': 'other',
        })
        await setup({ attributes }).run(replyingAgent(), params())

        expect(otel.span(ROOT).attributes).toMatchObject({
            'app.user.id': actor.userId,
            'gen_ai.agent.name': 'support-agent',
        })
    })

    it('records duration and token metrics', async () => {
        await setup().run(
            createAgent(async (ctx, harness) => {
                await saveModelCall(ctx)
                await saveModelCall(ctx)
                reply(ctx, harness)
            }),
            params(),
        )
        const model = {
            'gen_ai.operation.name': 'chat',
            'gen_ai.provider.name': 'anthropic',
            'gen_ai.request.model': 'claude-haiku-5-5',
        }
        const tokens = { ...model, 'gen_ai.token.modality': 'unknown' }

        expect(await otel.points('gen_ai.client.inference.usage.input_tokens')).toMatchObject([
            { attributes: tokens, value: 320 },
        ])
        expect(await otel.points('gen_ai.client.inference.usage.output_tokens')).toMatchObject([
            { attributes: tokens, value: 40 },
        ])
        expect(await otel.points('gen_ai.client.operation.duration')).toMatchObject([
            { attributes: model, value: { count: 2, sum: 0.08 } },
        ])
        expect(await otel.points('gen_ai.invoke_agent.duration')).toMatchObject([
            { attributes: { 'gen_ai.agent.name': 'support-agent' }, value: { count: 1 } },
        ])
    })

    describe('when telemetry fails', () => {
        const agent = () => replyingAgent('still here')

        const breakReads = () => {
            const failure = new Error('database down')
            vi.spyOn(MongoRepository.prototype, 'findAll').mockRejectedValue(failure)
            return failure
        }

        it('still returns the result, ends the run span and calls onError', async () => {
            const failure = breakReads()
            const onError = vi.fn()
            const result = await setup({ onError }).run(agent(), params())

            expect(result.data?.lastAnswer).toBe('still here')
            expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
            expect(otel.span(ROOT).ended).toBe(true)
        })

        it('survives an attributes callback and an onError that throw', async () => {
            const log = vi.spyOn(diag, 'error')
            const fail = () => {
                throw new Error('bad callback')
            }
            const result = await setup({ attributes: fail, onError: fail }).run(agent(), params())

            expect(result.data?.lastAnswer).toBe('still here')
            expect(log).toHaveBeenCalledOnce()
        })

        it('uses the OpenTelemetry diagnostic logger without onError', async () => {
            const failure = breakReads()
            const log = vi.spyOn(diag, 'error')
            await setup().run(agent(), params())

            expect(log).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure)
        })
    })

    it('ends the run span and rethrows when the agent rejects', async () => {
        const agent = createAgent(() => Promise.resolve())
        vi.spyOn(agent, 'run').mockRejectedValue(new Error('unexpected'))

        await expect(setup().run(agent, params())).rejects.toThrow('unexpected')
        expect(otel.span(ROOT).status).toEqual({
            code: SpanStatusCode.ERROR,
            message: 'unexpected',
        })
        expect(await otel.points('gen_ai.invoke_agent.duration')).toMatchObject([
            { attributes: { 'error.type': '_OTHER' }, value: { count: 1 } },
        ])
    })
})
