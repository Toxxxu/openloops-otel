# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-10

### Fixed

- A run in which `agent.run` throws is now counted in `gen_ai.invoke_agent.duration`.
- The usage example in the README now calls `configure`, without which openloops cannot connect to its database.

### Added

- A screenshot of a real trace in the README.

## [0.1.0] - 2026-12-08

### Added

- `createTelemetry`, which records openloops agent runs with OpenTelemetry.
- Spans for agent runs, model calls and tool calls, with token usage, cost and errors.
- Metrics for run duration, model call duration, and input and output tokens.
- `captureContent` option to record tool arguments and results. It is off by default.

[0.1.1]: https://github.com/Toxxxu/openloops-otel/releases/tag/v0.1.1
[0.1.0]: https://github.com/Toxxxu/openloops-otel/releases/tag/v0.1.0
