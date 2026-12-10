import {
    context,
    diag,
    metrics as metricsApi,
    SpanKind,
    trace,
    type Context,
    type Span,
} from '@opentelemetry/api'
import type { AgentRunResult } from 'openloops/core'
import { ATTR, OPERATION, UNKNOWN_ERROR } from './attributes.js'
import { readModelCalls } from './llm-calls.js'
import { createMetrics, type RunMetrics } from './metrics.js'
import { answerIdOf, captureRun } from './run-capture.js'
import { failureOf } from './run-outcome.js'
import { markFailed, recordModelSpan, recordToolSpan } from './spans.js'
import { readToolCalls } from './tool-calls.js'
import type { RunParams, Telemetry, TelemetryOptions } from './types.js'

const SCOPE_NAME = '@toxxxu/openloops-otel'

interface FinishedRun {
    span: Span
    spanContext: Context
    result: AgentRunResult
    params: RunParams
    answerId: string | undefined
    startTime: number
    endTime: number
}

export function createTelemetry(options: TelemetryOptions): Telemetry {
    const { agentName, captureContent = false } = options
    const tracer = (options.tracerProvider ?? trace).getTracer(SCOPE_NAME)
    let metrics: RunMetrics | undefined

    // Instruments created before the app registers its global MeterProvider would never record.
    const getMetrics = () =>
        (metrics ??= createMetrics((options.meterProvider ?? metricsApi).getMeter(SCOPE_NAME)))

    const report = (error: unknown): void => {
        try {
            if (options.onError) options.onError(error)
            else diag.error(`${SCOPE_NAME}: telemetry could not be recorded`, error)
        } catch (reportError) {
            diag.error(`${SCOPE_NAME}: onError failed`, reportError)
        }
    }

    const attempt = <T>(task: () => T): T | undefined => {
        try {
            return task()
        } catch (error) {
            report(error)
            return undefined
        }
    }

    const recordResult = (run: FinishedRun): void => {
        const { span, spanContext, result, startTime, endTime } = run
        const chat = result.data
        const failure = failureOf(result)

        if (chat?._id) span.setAttribute(ATTR.conversationId, String(chat._id))
        if (chat?.state?.status) span.setAttribute(ATTR.chatStatus, chat.state.status)
        if (failure) markFailed(span, failure.type, failure.message)

        getMetrics().recordRun({
            agentName,
            durationMs: endTime - startTime,
            errorType: failure?.type,
        })

        for (const call of readToolCalls(result, startTime)) {
            recordToolSpan(tracer, spanContext, call, captureContent)
        }
    }

    const recordModelCalls = async (run: FinishedRun): Promise<void> => {
        if (run.answerId === undefined) return

        const calls = await readModelCalls(run.answerId, run.params.actor)

        for (const call of calls) {
            recordModelSpan(tracer, run.spanContext, call)
            getMetrics().recordModelCall(call)
        }

        run.span.setAttribute(
            ATTR.costUsd,
            calls.reduce((total, call) => total + call.costUsd, 0),
        )
    }

    return {
        async run(agent, params) {
            const capture = attempt(() => captureRun(agent))
            const customAttributes = attempt(() => options.attributes?.(params))
            const startTime = Date.now()
            const span = tracer.startSpan(`${OPERATION.invokeAgent} ${agentName}`, {
                kind: SpanKind.INTERNAL,
                startTime,
                attributes: {
                    ...customAttributes,
                    [ATTR.operationName]: OPERATION.invokeAgent,
                    [ATTR.agentName]: agentName,
                },
            })
            const spanContext = trace.setSpan(context.active(), span)
            let result: AgentRunResult

            try {
                result = await context.with(spanContext, () => agent.run(params))
            } catch (error) {
                const endTime = Date.now()

                markFailed(span, UNKNOWN_ERROR, error instanceof Error ? error.message : undefined)
                attempt(() => {
                    getMetrics().recordRun({
                        agentName,
                        durationMs: endTime - startTime,
                        errorType: UNKNOWN_ERROR,
                    })
                })
                span.end(endTime)
                throw error
            }

            const endTime = Date.now()
            const answerId = answerIdOf(capture, result)
            const run = { span, spanContext, result, params, answerId, startTime, endTime }

            attempt(() => {
                recordResult(run)
            })
            await recordModelCalls(run).catch(report)
            span.end(endTime)

            return result
        },
    }
}
