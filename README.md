# OpenAI API Mock

Mock the OpenAI API (and OpenAI-compatible APIs) in Node.js, so tests and local development never call the real API or spend money.

[![Tests](https://github.com/chihebnabil/openai-api-mock/actions/workflows/test.yml/badge.svg)](https://github.com/chihebnabil/openai-api-mock/actions/workflows/test.yml)

Works with the official `openai` SDK, `fetch` and any HTTP client, because it intercepts requests with [nock](https://github.com/nock/nock). Mocked endpoints:

- **Chat Completions**: plain, streaming, tool calls and legacy function calls
- **Responses API**: plain, streaming and function calls
- **Embeddings**: deterministic vectors with real dimensions and validation
- **Image generation**: DALL·E URLs, `b64_json`, and `gpt-image` models with token usage

Every response carries a realistic `usage` block (tokens grow with the prompt and the reply), so code that tracks tokens or cost can be tested too.

## Table of Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [When mocking turns on](#when-mocking-turns-on)
- [Options](#options)
- [Control methods](#control-methods)
- [Token usage](#token-usage)
- [Streaming](#streaming)
- [Responses API](#responses-api)
- [Embeddings](#embeddings)
- [Images](#images)
- [OpenAI-compatible services](#openai-compatible-services)
- [Unmocked endpoints](#unmocked-endpoints)
- [Consistent outputs for testing](#consistent-outputs-for-testing)
- [See what each customer costs you in production](#see-what-each-customer-costs-you-in-production)
- [Upgrading from 0.4](#upgrading-from-04)
- [TypeScript](#typescript)
- [License](#license)

## Installation

```sh
npm install -D openai-api-mock
```

Requires Node.js 20.19+ or 22.13+.

## Quick start

```js
import OpenAI from 'openai';
import { mockOpenAIResponse } from 'openai-api-mock';

mockOpenAIResponse(true); // true = mock regardless of NODE_ENV

const openai = new OpenAI({ apiKey: 'test-key' });

const response = await openai.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Suggest 5 recipes' }],
});
```

```js
{
  id: 'chatcmpl-Xq3...',
  object: 'chat.completion',
  created: 1764456000,
  model: 'gpt-4o-mini', // the model you asked for
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: 'Cometes adulescens videlicet...', refusal: null },
      logprobs: null,
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 },
  system_fingerprint: null,
}
```

CommonJS works too: `const { mockOpenAIResponse } = require('openai-api-mock');`

## When mocking turns on

Mocking is opt-in, so a production server can never serve fake AI responses by accident.

| Condition                                  | Mocks? |
| ------------------------------------------ | ------ |
| `mockOpenAIResponse(true)`                 | Yes    |
| `OPENAI_API_MOCK=1` (or `true`, `on`)      | Yes    |
| `OPENAI_API_MOCK=0` (or `false`, `off`)    | No     |
| `NODE_ENV=development`                     | Yes    |
| `NODE_ENV` unset, `production` or `test`   | No     |

`OPENAI_API_MOCK` wins over `NODE_ENV`. When mocking is off, `mockOpenAIResponse()` returns `{ isActive: false }` and changes nothing.

## Options

```js
mockOpenAIResponse(force, {
  baseUrl: 'https://api.openai.com', // OpenAI or any OpenAI-compatible service
  latency: 0, // ms before each response starts
  streamChunkDelay: 20, // ms between streamed chunks
  includeErrors: false, // randomly fail some requests
  errorRate: 0.05, // share of requests that fail when includeErrors is on
  seed: null, // number or string for reproducible outputs
  useFixedResponses: false, // return fixed templates instead of generated text
  logRequests: false, // log request bodies to the console
});
```

With `includeErrors`, chat, Responses and embeddings requests fail with a `429 rate_limit_exceeded`, and image requests with a `400 content_policy_violation`. Error bodies have the same `message`, `type`, `param` and `code` fields as the real API, and which requests fail follows `seed`.

## Control methods

```js
const mock = mockOpenAIResponse(true);

mock.isActive; // true when mocking turned on
mock.stopMocking(); // remove this library's mocks (your own nock mocks stay)
mock.setSeed(12345); // deterministic outputs from here on
mock.resetSeed(); // back to random outputs
mock.getResponseTemplates(); // the fixed templates
mock.createResponseTemplate('SIMPLE_CHAT', { choices: [{ message: { content: 'Hi' } }] });

// Mock any other endpoint on the same base URL
mock.addCustomEndpoint('GET', '/v1/models', () => [200, { object: 'list', data: [] }]);
```

`stopMocking` is also exported on its own: `import { stopMocking } from 'openai-api-mock'`.

## Token usage

Usage is estimated the way OpenAI counts it, at about 4 characters per token:

- **Prompt tokens**: the text of every message, plus the chat format's per-message overhead, plus tool and function schemas. Image inputs count 85 tokens each.
- **Completion tokens**: the length of the generated reply, or of the tool call's name and arguments.
- **`max_tokens` / `max_completion_tokens`** (Chat) and **`max_output_tokens`** (Responses) cut the reply to fit and report `finish_reason: 'length'` or `status: 'incomplete'`.

The numbers are estimates, not tokenizer-exact, but they move the way real usage does: a longer prompt costs more.

## Streaming

```js
const stream = await openai.chat.completions.create({
  model: 'gpt-4o-mini',
  stream: true,
  stream_options: { include_usage: true },
  messages: [{ role: 'user', content: 'Hello' }],
});

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
  if (chunk.usage) console.log(chunk.usage);
}
```

Streams match the real API: one `id` for every chunk, `role` in the first delta, a final chunk with `finish_reason`, and, when `stream_options.include_usage` is set, a last chunk with empty `choices` and the token usage. Requests with tools stream `tool_calls` deltas, so `openai.chat.completions.stream(...).finalChatCompletion()` assembles them like a real call.

## Responses API

```js
const response = await openai.responses.create({
  model: 'gpt-4o-mini',
  instructions: 'Be brief.',
  input: 'Hello there',
});

response.output_text; // generated text
response.usage; // { input_tokens, output_tokens, total_tokens, ... }
```

- `stream: true` emits the same events as the real API, from `response.created` through `response.output_text.delta` to `response.completed` (with usage). The SDK's `openai.responses.stream(...)` helper works too.
- Function tools (`tools: [{ type: 'function', name, parameters }]`) return a `function_call` output item with arguments generated from the schema. `tool_choice: 'none'` returns text instead.

## Embeddings

The embeddings endpoint is mocked with full API compatibility: model dimension defaults (`1536` for `ada-002`/`3-small`, `3072` for `3-large`), the `dimensions` parameter, `encoding_format: 'base64'`, array and token-array inputs, usage reporting, and the same validation errors as the real API (missing parameters, non-embedding models, oversized arrays, etc.).

```js
const response = await openai.embeddings.create({
  model: 'text-embedding-3-small',
  input: 'The food was delicious and the waiter...',
});
// { object: 'list', data: [{ object: 'embedding', index: 0, embedding: [/* 1536 floats */] }],
//   model: 'text-embedding-3-small', usage: { prompt_tokens: 11, total_tokens: 11 } }
```

**Deterministic vectors.** Vectors are derived from a hash of the input, not random, so the same input always produces the same unit-length vector, regardless of seeds, call order or test runs. That makes them ideal for snapshot tests and for checking cosine-similarity or deduplication logic in CI.

> Vectors are deterministic but not semantically meaningful: two different strings do not produce similar vectors.

## Images

| Request                                          | Response                                                    |
| ------------------------------------------------ | ----------------------------------------------------------- |
| DALL·E (default)                                 | `url: 'https://placehold.co/1024x1024.png'` (uses `size`)   |
| `response_format: 'b64_json'`                    | `b64_json` that decodes to a real PNG                       |
| `model: 'gpt-image-1'` (any `gpt-image-*` model) | `b64_json` plus `usage`, with output tokens by `quality`    |

## OpenAI-compatible services

Set `baseUrl` to the service you call. The mock matches any path under it that ends in a known endpoint, so these all work:

```js
// Ollama, LM Studio, vLLM, LocalAI: the client calls /v1/chat/completions
mockOpenAIResponse(true, { baseUrl: 'http://localhost:11434' });
const ollama = new OpenAI({ apiKey: 'ollama', baseURL: 'http://localhost:11434/v1' });

// A base URL that already includes /v1
mockOpenAIResponse(true, { baseUrl: 'http://localhost:1234/v1' });

// Azure OpenAI: /openai/deployments/{deployment}/chat/completions?api-version=...
mockOpenAIResponse(true, { baseUrl: 'https://my-resource.openai.azure.com' });
const azure = new AzureOpenAI({
  endpoint: 'https://my-resource.openai.azure.com',
  apiKey: 'test-key',
  apiVersion: '2024-10-21',
  deployment: 'my-gpt-4o',
});
// When the body has no model, the deployment name is used: response.model === 'my-gpt-4o'
```

Only the `baseUrl` host is intercepted. Requests to every other host go out as usual.

## Unmocked endpoints

Any other request under `baseUrl` gets a `404` with a clear message instead of reaching the real API:

```
404 openai-api-mock: GET /v1/models is not mocked. Add it with mock.addCustomEndpoint().
```

So a forgotten endpoint never bills your OpenAI account and never shows up as a vague "Connection error". Add what you need with `addCustomEndpoint`. If you also register your own nock interceptors on the same host, register them before calling `mockOpenAIResponse`, because nock tries interceptors in the order they were added.

## Consistent outputs for testing

### Seeds

```js
const mock = mockOpenAIResponse(true, { seed: 12345 });

const a = await openai.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello' }] });
mock.setSeed(12345);
const b = await openai.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello' }] });

a.choices[0].message.content === b.choices[0].message.content; // true
```

The mock uses its own Faker instance, so seeding it never changes the `faker` your own tests use.

### Fixed response templates

```js
mockOpenAIResponse(true, { useFixedResponses: true });

const response = await openai.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Any message' }],
});
response.choices[0].message.content; // "This is a consistent test response."
```

Templates exist for `SIMPLE_CHAT`, `FUNCTION_CALL`, `TOOL_CALL`, `RESPONSE` (Responses API), `IMAGE_GENERATION` and `EMBEDDING`. They report the model you requested. Streaming requests are always generated.

For more examples, see [CONSISTENCY_EXAMPLES.md](./CONSISTENCY_EXAMPLES.md).

## See what each customer costs you in production

This mock keeps your tests from spending money. Once you ship, [FlareLog](https://flarelog.dev), which I also build, shows what every AI call costs per customer, feature and plan, and your margin on each plan. You turn it on with one flag in its SDK.

Because this mock returns realistic `usage`, you can try that locally before spending anything on OpenAI:

```js
import OpenAI from 'openai';
import { mockOpenAIResponse } from 'openai-api-mock';
import { flarelog, withAIContext } from '@flarelog/sdk';

mockOpenAIResponse(true); // only api.openai.com is mocked; FlareLog's own requests go out
flarelog({ apiKey: process.env.FLARELOG_API_KEY, ai: true });

const openai = new OpenAI({ apiKey: 'test-key' });
await withAIContext({ userId: 'cus_123', feature: 'chat', plan: 'pro' }, () =>
  openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'Hello' }],
  }),
);
```

The calls show up in FlareLog's AI cost view, priced at the model's real rates and grouped by customer. See the [FlareLog docs](https://docs.flarelog.dev) for setup.

## Upgrading from 0.4

0.5.0 changes some defaults. See [CHANGELOG.md](./CHANGELOG.md) for the full list.

- **Mocking no longer turns on when `NODE_ENV` is unset.** Pass `true`, set `OPENAI_API_MOCK=1`, or set `NODE_ENV=development`.
- **`stopMocking()` only removes this library's mocks.** If you relied on it to clear your own nock mocks, call `nock.cleanAll()` yourself.
- **`model` is returned as requested** (`gpt-4o-mini`, not `gpt-4o-mini-mock`).
- **`usage` is estimated from the request** instead of fixed numbers. Fixed templates keep their fixed usage.
- **Unmocked endpoints on the base URL answer 404** instead of failing with a network error.
- **DALL·E image URLs point to placehold.co.** The old placeholder host no longer exists.

## TypeScript

Type definitions are included:

```typescript
import { mockOpenAIResponse, stopMocking, type MockOptions } from 'openai-api-mock';

const options: MockOptions = { seed: 12345, errorRate: 0.1, includeErrors: true };
const mock = mockOpenAIResponse(true, options);

mock.addCustomEndpoint('POST', '/v1/custom', (uri, body) => [200, { custom: 'response' }]);
stopMocking();
```

## License

MIT
