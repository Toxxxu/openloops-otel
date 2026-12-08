import { LLMCallStatus } from 'openloops/llmcalls'
import { describe, expect, it } from 'vitest'
import { toModelCall } from '../src/llm-calls.js'
import { modelResponse } from './support/agent.js'

describe('toModelCall', () => {
    const createdAt = new Date('2026-01-01T00:00:10.000Z')

    it('works out the start from the time the call was saved and its duration', () => {
        const call = toModelCall({ createdAt, durationMs: 1500, response: modelResponse() })

        expect(call.endTime).toBe(createdAt.getTime())
        expect(call.startTime).toBe(createdAt.getTime() - 1500)
    })

    it('adds cached tokens to the input total', () => {
        const response = modelResponse({ input: 5, cacheRead: 7, cacheWrite: 11, reasoning: 3 })

        expect(toModelCall({ createdAt, response })).toMatchObject({
            inputTokens: 23,
            cacheReadTokens: 7,
            cacheWriteTokens: 11,
            reasoningTokens: 3,
        })
    })

    it.each([
        ['google', 'gcp.gemini'],
        ['amazon-bedrock', 'aws.bedrock'],
        ['openai', 'openai'],
        ['my-gateway', 'my-gateway'],
    ])('names the provider %s as %s', (provider, expected) => {
        expect(
            toModelCall({ createdAt, response: { ...modelResponse(), provider } }).provider,
        ).toBe(expected)
    })

    it('accepts a failed call saved without a response', () => {
        expect(
            toModelCall({ createdAt, status: LLMCallStatus.FAILED, error: 'timeout' }),
        ).toMatchObject({
            provider: 'unknown',
            model: 'unknown',
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            failed: true,
            error: 'timeout',
        })
    })
})
