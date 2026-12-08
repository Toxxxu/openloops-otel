import type { Attributes, MeterProvider, TracerProvider } from '@opentelemetry/api'
import type { Agent, AgentRunResult } from 'openloops/core'

export type RunParams = Parameters<Agent['run']>[0]

export interface TelemetryOptions {
    agentName: string
    captureContent?: boolean
    attributes?: (params: RunParams) => Attributes
    onError?: (error: unknown) => void
    tracerProvider?: TracerProvider
    meterProvider?: MeterProvider
}

export interface Telemetry {
    run(agent: Agent, params: RunParams): Promise<AgentRunResult>
}
