import type { AgentRunResult } from 'openloops/core'
import { describe, expect, it } from 'vitest'
import { failureOf } from '../src/run-outcome.js'

function resultWith(state: object, rest: Partial<AgentRunResult> = {}): AgentRunResult {
    return { data: { state }, ...rest } as unknown as AgentRunResult
}

describe('failureOf', () => {
    const lastError = { code: 'LLM_RATE_LIMITED', message: 'Too many requests' }

    it.each(['idle', 'awaiting_user_input', 'awaiting_user_confirmation'])(
        'does not count a chat in status %s as a failure',
        (status) => {
            expect(failureOf(resultWith({ status, lastError }))).toBeUndefined()
        },
    )

    it('prefers the error code of the run, as for a reached quota', () => {
        const result = resultWith(
            { status: 'failed', lastError },
            { error: 'Quota reached', errorCode: 'SPENDING_QUOTA_REACHED' },
        )

        expect(failureOf(result)).toEqual({
            type: 'SPENDING_QUOTA_REACHED',
            message: 'Quota reached',
        })
    })

    it('uses the last error of the chat when the run has no code', () => {
        expect(failureOf(resultWith({ status: 'failed', lastError }, { error: 'x' }))?.type).toBe(
            'LLM_RATE_LIMITED',
        )
        expect(failureOf(resultWith({ status: 'failed', lastError }))).toEqual({
            type: 'LLM_RATE_LIMITED',
            message: 'Too many requests',
        })
    })

    it('falls back to a generic type', () => {
        expect(failureOf({ error: 'Message is required' })?.type).toBe('_OTHER')
    })
})
