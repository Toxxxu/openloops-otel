import type { AgentRunResult } from 'openloops/core'
import { AgentAction, type AgentActionProps } from 'openloops/tasks'
import { describe, expect, it } from 'vitest'
import { readToolCalls } from '../src/tool-calls.js'

const RUN_START = 1_000

function resultWith(...actions: AgentActionProps[]): AgentRunResult {
    const tasks = [{ actions: actions.map((action) => AgentAction.fromJSON(action)) }]

    return { data: { tasks } } as unknown as AgentRunResult
}

describe('readToolCalls', () => {
    const finished = {
        name: 'search',
        status: 'completed',
        startedAt: new Date(1_100),
        completedAt: new Date(1_200),
    } as const

    it('reads the calls finished during the run', () => {
        expect(readToolCalls(resultWith(finished), RUN_START)).toMatchObject([
            { name: 'search', startTime: 1_100, endTime: 1_200, outcome: 'completed' },
        ])
    })

    it('skips calls of earlier runs and calls that have not finished', () => {
        const earlier = { ...finished, startedAt: new Date(800), completedAt: new Date(900) }

        expect(
            readToolCalls(
                resultWith(
                    earlier,
                    { name: 'search', status: 'pending' },
                    { name: 'search', status: 'skipped', completedAt: new Date(1_200) },
                ),
                RUN_START,
            ),
        ).toEqual([])
    })

    it.each(['respond', 'ask_user', 'invalid_response', 'invalid_action'])(
        'does not report %s as a tool',
        (name) => {
            expect(readToolCalls(resultWith({ ...finished, name }), RUN_START)).toEqual([])
        },
    )

    it('returns nothing when the run has no chat', () => {
        expect(readToolCalls({ error: 'no chat' }, RUN_START)).toEqual([])
    })
})
