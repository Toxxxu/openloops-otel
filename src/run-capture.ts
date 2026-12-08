import type { Agent, AgentRunResult } from 'openloops/core'
import { Guard } from 'openloops/guardrails'

export interface RunCapture {
    answerId?: string
}

const captures = new WeakMap<Agent, RunCapture>()

/**
 * Hooks receive no arguments, so a guard that always passes is the only public way to learn the
 * `answerId` of a run that fails before it replies.
 */
export function captureRun(agent: Agent): RunCapture {
    const existing = captures.get(agent)

    if (existing) {
        delete existing.answerId
        return existing
    }

    const capture: RunCapture = {}

    agent.addGuard(
        new Guard({
            name: 'openloops_otel_capture',
            description: 'Reads the id of the run. Never blocks.',
            type: 'input',
            reply: '',
            handler: ({ skillParams }) => {
                capture.answerId = skillParams.answerId
                return { passed: true }
            },
        }),
    )
    captures.set(agent, capture)

    return capture
}

/**
 * Another guard can block the message before the capturing one runs. The blocked reply then carries
 * the id. After an error the last message may belong to an earlier run, so it is not used.
 */
export function answerIdOf(
    capture: RunCapture | undefined,
    result: AgentRunResult,
): string | undefined {
    if (capture?.answerId !== undefined || result.error !== undefined) return capture?.answerId

    return result.data?.messages?.at(-1)?.answerId?.toString()
}
