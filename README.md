# @toxxxu/openloops-otel

OpenTelemetry traces and metrics for [openloops](https://github.com/jbarcosdev/openloops) agent runs.

Each run becomes one trace that contains its model calls and tool calls, with durations, token usage, cost and errors:

```
invoke_agent support               4.2 s   $0.0031
├─ chat claude-haiku-5-5           1.3 s   1,840 input tokens, 96 output tokens
├─ execute_tool get_order_status   0.2 s
└─ chat claude-haiku-5-5           1.1 s   2,010 input tokens, 154 output tokens
```

![A trace of one agent run in Jaeger](https://raw.githubusercontent.com/Toxxxu/openloops-otel/main/docs/trace.png)

A real run in [Jaeger](https://www.jaegertracing.io), with a Gemini model and one tool.

## Why

openloops already records the duration, status, token usage and cost of every model call in MongoDB. This package makes that data available in the monitoring tools a team already uses, next to the HTTP requests and database queries of the same application.

It uses [OpenTelemetry](https://opentelemetry.io) and its [conventions for generative AI](https://github.com/open-telemetry/semantic-conventions-genai), so it works with any backend that accepts OpenTelemetry data. It is a separate, optional package and needs no changes in openloops.

## Install

```bash
npm install @toxxxu/openloops-otel openloops nanosaas @opentelemetry/api
```

Requires Node.js 22 or later and openloops 0.27. ESM and CommonJS are both supported.

The package only depends on the OpenTelemetry API. To send the data somewhere, the application also needs an SDK:

```bash
npm install @opentelemetry/sdk-node
```

## Usage

Start the OpenTelemetry SDK once. Skip this file if your application already does it.

```ts
// instrumentation.ts
import { NodeSDK } from '@opentelemetry/sdk-node'

const sdk = new NodeSDK()

sdk.start()

process.once('SIGTERM', () => {
  void sdk.shutdown().finally(() => process.exit(0))
})
```

Then call `telemetry.run(agent, params)` where you would call `agent.run(params)`:

```ts
// support.ts
import { createTelemetry } from '@toxxxu/openloops-otel'
import { Actor, configure } from 'nanosaas/common'
import { Agent } from 'openloops/core'
import { AgiLoop } from 'openloops/loops'
import { Tool, type BaseParams } from 'openloops/tools'

// Once per process. openloops then reads its settings from the OPENLOOPS_ variables.
configure({ appName: 'openloops' })

const telemetry = createTelemetry({ agentName: 'support' })

const getOrderStatus = new Tool({
  name: 'get_order_status',
  description: 'Get the shipping status of an order',
  destructive: false,
  parameters: {
    type: 'object',
    properties: { orderId: { type: 'string', description: 'Id of the order' } },
    required: ['orderId'],
  },
  handler: async ({ orderId }: BaseParams & { orderId: string }) => {
    const response = await fetch(`https://shop.example.com/api/orders/${orderId}`)

    return { data: await response.json() }
  },
})

export async function answer(userId: string, message: string, chatId?: string) {
  const agent = new Agent({ loop: new AgiLoop(), tools: [getOrderStatus] })
  const result = await telemetry.run(agent, {
    input: { message, chatId },
    actor: Actor.fromClaims({ userId }),
  })

  return result.data?.lastAnswer
}
```

Load the instrumentation before the application and set where the data goes:

```bash
OTEL_SERVICE_NAME=support-api \
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 \
node --import ./dist/instrumentation.js ./dist/server.js
```

openloops needs its own settings too, such as `OPENLOOPS_DB_URI` for the MongoDB connection and the API key of the model provider. The `userId` must belong to a user that exists in that database. See its [configuration guide](https://github.com/jbarcosdev/openloops/blob/main/docs/configuration.md).

## API

### `createTelemetry(options)`

Returns a `Telemetry` object. Create one per kind of agent and reuse it for every run.

### `telemetry.run(agent, params)`

Runs the agent and records the run. It takes the same `params` as `agent.run`, returns the same result, and throws the same errors.

If recording fails, the result of the agent is still returned and the error goes to `onError`.

The first call with an `Agent` instance adds an input guard named `openloops_otel_capture` to it. The guard reads the id of the run and never blocks a message.

### Types

`Telemetry`, `TelemetryOptions` and `RunParams` (the parameters of `agent.run`) are exported.

## Configuration

| Option           | Type                                | Default              | Description                                                           |
| ---------------- | ----------------------------------- | -------------------- | --------------------------------------------------------------------- |
| `agentName`      | `string`                            | required             | Name of the agent in spans and metrics. Use a fixed name, not an id.  |
| `captureContent` | `boolean`                           | `false`              | Records tool arguments and results. See [Privacy](#privacy).          |
| `attributes`     | `(params: RunParams) => Attributes` | none                 | Extra attributes for the run span. They are not added to the metrics. |
| `onError`        | `(error: unknown) => void`          | OpenTelemetry `diag` | Called when telemetry could not be recorded.                          |
| `tracerProvider` | `TracerProvider`                    | global provider      | Provider used to create spans.                                        |
| `meterProvider`  | `MeterProvider`                     | global provider      | Provider used to create metrics.                                      |

For example, to tell scheduled runs from interactive ones and log telemetry problems:

```ts
const telemetry = createTelemetry({
  agentName: 'support',
  attributes: ({ options }) => ({ 'app.execution_mode': options?.executionMode ?? 'interactive' }),
  onError: (error) => logger.warn(error),
})
```

## What is recorded

### Spans

| Span                   | One per    | Main attributes                                                                                                                                                                                  |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `invoke_agent {agent}` | run        | `gen_ai.agent.name`, `gen_ai.conversation.id` (the chat id), `openloops.chat.status`, `openloops.usage.cost_usd` (total of the run)                                                              |
| `chat {model}`         | model call | `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.response.finish_reasons`, `openloops.call.origin`, `openloops.usage.cost_usd` |
| `execute_tool {tool}`  | tool call  | `gen_ai.tool.name`, `gen_ai.tool.call.id`                                                                                                                                                        |

Input tokens include cached tokens, as OpenTelemetry requires. Cached and reasoning tokens are also reported separately when there are any.

Failed spans have the status `ERROR` and an `error.type`:

- Run: the openloops error code, such as `USAGE_LIMIT_REACHED` or `AGENT_MAX_ITERATIONS_REACHED`.
- Tool call: `tool_failed` if the tool threw an error, or `tool_rejected` if openloops rejected the call before running it.
- Model call, or a run without an error code: `_OTHER`.

### Metrics

| Metric                                        | Type      | Unit      | Attributes                               |
| --------------------------------------------- | --------- | --------- | ---------------------------------------- |
| `gen_ai.invoke_agent.duration`                | histogram | `s`       | agent name, `error.type`                 |
| `gen_ai.client.operation.duration`            | histogram | `s`       | provider, model, `error.type`            |
| `gen_ai.client.inference.usage.input_tokens`  | counter   | `{token}` | provider, model, `gen_ai.token.modality` |
| `gen_ai.client.inference.usage.output_tokens` | counter   | `{token}` | provider, model, `gen_ai.token.modality` |

All of them also have `gen_ai.operation.name`. The modality is always `unknown`, because openloops does not record it.

The generative AI conventions are still in development, so these names may change. Changes will be listed in the [changelog](https://github.com/Toxxxu/openloops-otel/blob/main/CHANGELOG.md).

## Privacy

- Prompts and model replies are never recorded.
- Tool arguments, tool results and the messages of rejected tool calls are recorded only with `captureContent: true`.
- Error messages of runs, model calls and tools that threw are always recorded. Avoid putting personal data in the errors your tools throw.

## Limitations

- Model and tool spans are created when the run ends, with their original times. They do not appear while the run is in progress.
- Each run makes one extra database query, which finishes before the result is returned.
- Spans created inside a tool, such as HTTP requests, are children of the run span and not of the tool span.
- If openloops retries a tool call, only the last attempt is recorded.
- An `Agent` instance handles one run at a time, as in openloops. Create one instance per concurrent run.
- In an application that uses `runWithTenant`, call `telemetry.run` inside it, so the query uses the database of that tenant.

## License

[MIT](https://github.com/Toxxxu/openloops-otel/blob/main/LICENSE)
