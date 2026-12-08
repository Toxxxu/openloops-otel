import {
    SpanKind,
    SpanStatusCode,
    type Attributes,
    type Context,
    type Span,
    type Tracer,
} from '@opentelemetry/api'
import { ATTR, OPERATION, UNKNOWN_ERROR } from './attributes.js'
import type { ModelCall } from './llm-calls.js'
import type { ToolCall } from './tool-calls.js'

export function recordModelSpan(tracer: Tracer, parent: Context, call: ModelCall): void {
    const span = tracer.startSpan(
        `${OPERATION.chat} ${call.model}`,
        { kind: SpanKind.CLIENT, startTime: call.startTime, attributes: modelAttributes(call) },
        parent,
    )

    if (call.failed) markFailed(span, UNKNOWN_ERROR, call.error)
    span.end(call.endTime)
}

export function recordToolSpan(
    tracer: Tracer,
    parent: Context,
    call: ToolCall,
    captureContent: boolean,
): void {
    const span = tracer.startSpan(
        `${OPERATION.executeTool} ${call.name}`,
        {
            kind: SpanKind.INTERNAL,
            startTime: call.startTime,
            attributes: {
                [ATTR.operationName]: OPERATION.executeTool,
                [ATTR.toolName]: call.name,
                ...optional(ATTR.toolCallId, call.callId),
                ...(captureContent && {
                    ...optional(ATTR.toolArguments, serialize(call.args)),
                    ...optional(ATTR.toolResult, serialize(call.output)),
                }),
            },
        },
        parent,
    )

    if (call.outcome === 'failed') markFailed(span, 'tool_failed', call.error)
    if (call.outcome === 'rejected') {
        // The message can quote the arguments, so it counts as content.
        markFailed(span, 'tool_rejected', captureContent ? call.error : undefined)
    }
    span.end(call.endTime)
}

export function markFailed(span: Span, type: string, message?: string): void {
    span.setAttribute(ATTR.errorType, type)
    span.setStatus({ code: SpanStatusCode.ERROR, ...(message !== undefined && { message }) })
}

function modelAttributes(call: ModelCall): Attributes {
    return {
        [ATTR.operationName]: OPERATION.chat,
        [ATTR.providerName]: call.provider,
        [ATTR.requestModel]: call.model,
        [ATTR.inputTokens]: call.inputTokens,
        [ATTR.outputTokens]: call.outputTokens,
        [ATTR.costUsd]: call.costUsd,
        ...optional(ATTR.cacheReadTokens, call.cacheReadTokens || undefined),
        ...optional(ATTR.cacheWriteTokens, call.cacheWriteTokens || undefined),
        ...optional(ATTR.reasoningTokens, call.reasoningTokens || undefined),
        ...optional(ATTR.responseId, call.responseId),
        ...optional(ATTR.responseModel, call.responseModel),
        ...optional(ATTR.finishReasons, call.stopReason && [call.stopReason]),
        ...optional(ATTR.callOrigin, call.origin),
    }
}

function optional(key: string, value: Attributes[string]): Attributes {
    return value === undefined ? {} : { [key]: value }
}

function serialize(value: unknown): string | undefined {
    if (value === undefined || typeof value === 'string') return value

    try {
        return JSON.stringify(value)
    } catch {
        return undefined
    }
}
