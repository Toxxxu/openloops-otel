import { AgentStatus, type AgentRunResult } from 'openloops/core'
import { UNKNOWN_ERROR } from './attributes.js'

export interface RunFailure {
    type: string
    message?: string
}

/**
 * Some failures, such as reaching the iteration limit, leave `result.error` empty and are only
 * visible in the state of the chat.
 */
export function failureOf({ data, error, errorCode }: AgentRunResult): RunFailure | undefined {
    const lastError = data?.state?.lastError

    if (error !== undefined || errorCode !== undefined) {
        return { type: errorCode ?? lastError?.code ?? UNKNOWN_ERROR, message: error }
    }

    if (data?.state?.status === AgentStatus.FAILED) {
        return { type: lastError?.code ?? UNKNOWN_ERROR, message: lastError?.message }
    }

    return undefined
}
