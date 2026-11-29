# Changelog

## 0.5.0

### Breaking changes

- Mocking no longer turns on when `NODE_ENV` is unset. It turns on with `force`, `OPENAI_API_MOCK=1` or `NODE_ENV=development`, so a production server that never sets `NODE_ENV` can't serve fake responses.
- `stopMocking()` only removes this library's mocks. It used to call `nock.cleanAll()`, which also deleted the host project's own nock mocks.
- The mock no longer calls `nock.enableNetConnect()`, which overrode a project's own `disableNetConnect()` setting. Unmocked endpoints on the base URL now answer a `404` that names the endpoint, so they still never reach the real API.
- `model` is returned as requested instead of with a `-mock` suffix.
- `usage` is estimated from the request and the generated reply instead of fixed numbers.
- DALL·E image URLs point to `placehold.co`. `via.placeholder.com` no longer exists.
- Requires Node.js 20.19+ or 22.13+, the same as `@faker-js/faker` 10.

### Added

- Responses API (`/v1/responses`): plain, streaming (semantic events) and function calls.
- Streaming tool calls and legacy function calls for Chat Completions.
- `stream_options.include_usage` support, a final chunk with `finish_reason`, and one id across chunks.
- `max_tokens`, `max_completion_tokens` and `max_output_tokens` truncate the reply and report `length` / `incomplete`.
- `OPENAI_API_MOCK` environment variable to turn mocking on or off.
- `errorRate` and `streamChunkDelay` options. Error injection now follows `seed`.
- Error bodies carry `type`, `param` and `code` like the real API.
- Images: `response_format: 'b64_json'`, `gpt-image-*` models with token usage, and a default size.
- `RESPONSE` fixed template.
- `stopMocking` is declared in the TypeScript types.

### Fixed

- Base URLs: a host-only `baseUrl` now matches clients that call `/v1/...` (Ollama, LM Studio, vLLM), a `baseUrl` with a path works, and Azure `deployments/{name}/...?api-version=` paths match, using the deployment as the model when the body has none.
- `tool_choice: 'none'` and `function_call: 'none'` return text.
- Seeding uses a private Faker instance and no longer changes the project's global `faker`.

### Package

- `@faker-js/faker` is no longer bundled into `dist` on top of being a dependency, and sourcemaps are no longer published. The package is about 2 MB smaller unpacked.
- Releases are published from GitHub Actions with npm provenance.
