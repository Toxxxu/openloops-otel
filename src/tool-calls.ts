import type { AgentRunResult } from 'openloops/core'
import { ASK_USER, RESPOND } from 'openloops/tasks'

export interface ToolCall {
    name: string
    startTime: number
    endTime: number
    outcome: 'completed' | 'failed' | 'rejected'
    args?: unknown
    output?: unknown
    callId?: string
    error?: string
}

// openloops also stores the answer, questions to the user and malformed replies as actions.
const NOT_TOOLS = new Set([ASK_USER, RESPOND, 'invalid_response', 'invalid_action'])

/**
 * A chat carries the actions of earlier runs too, so only those finished since `runStart` count.
 * An action that openloops rejects before running it, for example for invalid arguments, has no
 * `startedAt`.
 */
export function readToolCalls(result: AgentRunResult, runStart: number): ToolCall[] {
    const actions = result.data?.tasks.flatMap((task) => task.actions) ?? []

    return actions.flatMap((action) => {
        const name = action.name ?? 'unknown'
        const startTime = action.startedAt?.getTime()
        const endTime = action.completedAt?.getTime()

        if (NOT_TOOLS.has(name) || !action.isTerminal) return []
        if (endTime === undefined || endTime < runStart) return []

        const failure = startTime === undefined ? 'rejected' : 'failed'

        return {
            name,
            startTime: startTime ?? endTime,
            endTime,
            outcome: action.status === 'failed' ? failure : 'completed',
            args: action.args,
            output: action.structuredOutput as unknown,
            callId: action.callId,
            error: action.error?.message,
        }
    })
}
