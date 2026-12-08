import type { Attributes, Meter } from '@opentelemetry/api'
import { ATTR, OPERATION, UNKNOWN_ERROR } from './attributes.js'
import type { ModelCall } from './llm-calls.js'

const CALL_DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60]

const RUN_DURATION_BUCKETS = [
    0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200, 21600, 43200, 86400,
]

export interface RunMetrics {
    recordRun(run: { agentName: string; durationMs: number; errorType?: string }): void
    recordModelCall(call: ModelCall): void
}

export function createMetrics(meter: Meter): RunMetrics {
    const runDuration = meter.createHistogram('gen_ai.invoke_agent.duration', {
        description: 'Duration of an agent run.',
        unit: 's',
        advice: { explicitBucketBoundaries: RUN_DURATION_BUCKETS },
    })
    const callDuration = meter.createHistogram('gen_ai.client.operation.duration', {
        description: 'Duration of a model call.',
        unit: 's',
        advice: { explicitBucketBoundaries: CALL_DURATION_BUCKETS },
    })
    const inputTokens = meter.createCounter('gen_ai.client.inference.usage.input_tokens', {
        description: 'Input tokens used, including cached tokens.',
        unit: '{token}',
    })
    const outputTokens = meter.createCounter('gen_ai.client.inference.usage.output_tokens', {
        description: 'Output tokens used, including reasoning tokens.',
        unit: '{token}',
    })

    return {
        recordRun({ agentName, durationMs, errorType }) {
            runDuration.record(durationMs / 1000, {
                [ATTR.operationName]: OPERATION.invokeAgent,
                [ATTR.agentName]: agentName,
                ...(errorType !== undefined && { [ATTR.errorType]: errorType }),
            })
        },
        recordModelCall(call) {
            const attributes: Attributes = {
                [ATTR.operationName]: OPERATION.chat,
                [ATTR.providerName]: call.provider,
                [ATTR.requestModel]: call.model,
            }
            const tokenAttributes = { ...attributes, [ATTR.tokenModality]: 'unknown' }

            callDuration.record((call.endTime - call.startTime) / 1000, {
                ...attributes,
                ...(call.failed && { [ATTR.errorType]: UNKNOWN_ERROR }),
            })
            if (call.inputTokens > 0) inputTokens.add(call.inputTokens, tokenAttributes)
            if (call.outputTokens > 0) outputTokens.add(call.outputTokens, tokenAttributes)
        },
    }
}
