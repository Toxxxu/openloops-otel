import { Actor, setErrorReporter } from 'nanosaas/common'
import { ObjectId } from 'nanosaas/db'
import { Agent, AgentStatus, type AgentLoop, type AgentLoopNode } from 'openloops/core'
import { createLLMCall, LLMCallStatus, type LLMCallProps } from 'openloops/llmcalls'
import type { Guard } from 'openloops/guardrails'
import type { Tool } from 'openloops/tools'

type NodeArgs = Parameters<AgentLoopNode>
export type RunContext = NodeArgs[0]
export type Harness = NodeArgs[1]

export const MODEL = { modelProvider: 'anthropic', modelName: 'claude-haiku-5-5' }

setErrorReporter(undefined)

export function createActor(): Actor {
    const userId = new ObjectId()

    return Actor.fromClaims({ userId: userId.toString() }).withProfile({ _id: userId })
}

export function createAgent(
    node: (ctx: RunContext, harness: Harness) => Promise<void>,
    options: { tools?: Tool[]; guards?: Guard[]; maxIterations?: number } = {},
): Agent {
    const loop = {
        name: 'test_loop',
        version: '1.0.0',
        author: { name: 'test', email: 'test@example.com' },
        initialNode: 'main',
        nodes: { main: node },
    } as unknown as AgentLoop

    return new Agent({ loop, ...options })
}

export function reply(ctx: RunContext, harness: Harness, text = 'done'): void {
    ctx.chat.state?.setStatus(AgentStatus.IDLE)
    harness.reply(text)
}

export async function saveModelCall(
    ctx: Pick<RunContext, 'answerId' | 'skillParams' | 'actor'>,
    overrides: Partial<LLMCallProps> = {},
): Promise<void> {
    await createLLMCall({
        payload: {
            origin: 'reasoning_engine',
            sessionId: ctx.skillParams.sessionId,
            answerId: ctx.answerId,
            status: LLMCallStatus.COMPLETED,
            durationMs: 40,
            response: modelResponse(),
            ...overrides,
        },
        actor: ctx.actor,
    })
}

export function modelResponse(
    usage: Partial<NonNullable<LLMCallProps['response']>['usage']> = {},
): NonNullable<LLMCallProps['response']> {
    return {
        role: 'assistant',
        content: [],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        responseId: 'msg_1',
        stopReason: 'stop',
        timestamp: 0,
        usage: {
            input: 100,
            output: 20,
            cacheRead: 50,
            cacheWrite: 10,
            totalTokens: 180,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.002 },
            ...usage,
        },
    }
}
