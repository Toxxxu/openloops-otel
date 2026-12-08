import type { Attributes } from '@opentelemetry/api'
import {
    AggregationTemporality,
    InMemoryMetricExporter,
    MeterProvider,
    PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics'
import {
    InMemorySpanExporter,
    SimpleSpanProcessor,
    TracerProvider,
    type ReadableSpan,
} from '@opentelemetry/sdk-trace'

export function createOtel() {
    const spanExporter = new InMemorySpanExporter()
    const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE)
    const tracerProvider = new TracerProvider({
        spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
    })
    const meterProvider = new MeterProvider({
        readers: [
            new PeriodicExportingMetricReader({
                exporter: metricExporter,
                exportIntervalMillis: 3_600_000,
            }),
        ],
    })

    return {
        tracerProvider,
        meterProvider,
        spans: () => spanExporter.getFinishedSpans(),
        span(name: string): ReadableSpan {
            const found = spanExporter.getFinishedSpans().find((span) => span.name === name)
            if (!found) throw new Error(`No span named "${name}"`)
            return found
        },
        async points(name: string): Promise<{ attributes: Attributes; value: unknown }[]> {
            metricExporter.reset()
            await meterProvider.forceFlush()
            return metricExporter
                .getMetrics()
                .flatMap((resource) => resource.scopeMetrics)
                .flatMap((scope) => scope.metrics)
                .filter((metric) => metric.descriptor.name === name)
                .flatMap(
                    (metric): { attributes: Attributes; value: unknown }[] => metric.dataPoints,
                )
        },
    }
}

export function millis([seconds, nanos]: ReadableSpan['startTime']): number {
    return Math.round(seconds * 1000 + nanos / 1e6)
}
