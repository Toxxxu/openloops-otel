import { ObjectId, Scope } from 'nanosaas/db'
import { LLMCallRepository, LLMCallStatus } from 'openloops/llmcalls'
import { toProviderName } from './attributes.js'
import type { RunParams } from './types.js'

export interface ModelCall {
    provider: string
    model: string
    startTime: number
    endTime: number
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    reasoningTokens: number
    costUsd: number
    failed: boolean
    error?: string
    origin?: string
    responseId?: string
    responseModel?: string
    stopReason?: string
}

type StoredCall = Awaited<ReturnType<LLMCallRepository['findByProps']>>['items'][number]

export async function readModelCalls(
    answerId: string,
    actor: RunParams['actor'],
): Promise<ModelCall[]> {
    const calls = await new LLMCallRepository()._.findAll({
        where: { answerId: new ObjectId(answerId) },
        options: { sortBy: { _id: 1 } },
        scope: Scope.canView(actor),
    })

    return calls.map(toModelCall)
}

/**
 * openloops reports cached tokens apart from `input`, while OpenTelemetry expects the input total
 * to include them. `createdAt` is set when the call is saved, right after the model answers.
 */
export function toModelCall(call: StoredCall): ModelCall {
    const { response } = call
    const usage = response?.usage
    const cacheReadTokens = usage?.cacheRead ?? 0
    const cacheWriteTokens = usage?.cacheWrite ?? 0
    const endTime = new Date(call.createdAt ?? Date.now()).getTime()

    return {
        provider: toProviderName(response?.provider ?? 'unknown'),
        model: response?.model ?? 'unknown',
        startTime: endTime - (call.durationMs ?? 0),
        endTime,
        inputTokens: (usage?.input ?? 0) + cacheReadTokens + cacheWriteTokens,
        outputTokens: usage?.output ?? 0,
        cacheReadTokens,
        cacheWriteTokens,
        reasoningTokens: usage?.reasoning ?? 0,
        costUsd: usage?.cost.total ?? 0,
        failed: call.status === LLMCallStatus.FAILED,
        error: call.error,
        origin: call.origin,
        responseId: response?.responseId,
        responseModel: response?.responseModel,
        stopReason: response?.stopReason,
    }
}
