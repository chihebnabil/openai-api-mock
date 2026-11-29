import OpenAI, { AzureOpenAI } from 'openai';
import { mockOpenAIResponse, stopMocking } from '../dist/index.js';

const openai = new OpenAI({ apiKey: 'test-key', maxRetries: 0 });
const weatherTool = {
  type: 'function',
  function: {
    name: 'get_weather',
    parameters: { type: 'object', properties: { city: { type: 'string' } } },
  },
};

describe('Token usage', () => {
  beforeEach(() => mockOpenAIResponse(true, { streamChunkDelay: 0 }));
  afterEach(() => stopMocking());

  test('returns the requested model unchanged', async () => {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(response.model).toBe('gpt-4o-mini');
  });

  test('prompt tokens grow with the prompt', async () => {
    const ask = content =>
      openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content }],
      });
    const short = await ask('hi');
    const long = await ask('word '.repeat(800));

    expect(long.usage.prompt_tokens).toBeGreaterThan(short.usage.prompt_tokens + 900);
    expect(long.usage.total_tokens).toBe(long.usage.prompt_tokens + long.usage.completion_tokens);
  });

  test('completion tokens match the generated text', async () => {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
    });
    const text = response.choices[0].message.content;
    expect(response.usage.completion_tokens).toBe(Math.ceil(text.length / 4));
  });

  test('max_tokens truncates the reply with finish_reason "length"', async () => {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      max_tokens: 2,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(response.choices[0].finish_reason).toBe('length');
    expect(response.usage.completion_tokens).toBeLessThanOrEqual(2);
  });

  test('tool_choice "none" answers with text', async () => {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      tools: [weatherTool],
      tool_choice: 'none',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(response.choices[0].finish_reason).toBe('stop');
    expect(response.choices[0].message.content).toEqual(expect.any(String));
  });
});

describe('Chat streaming', () => {
  beforeEach(() => mockOpenAIResponse(true, { streamChunkDelay: 0 }));
  afterEach(() => stopMocking());

  test('streams one id, a role, the text, finish_reason and usage', async () => {
    const stream = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: 'hi' }],
    });

    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);

    expect(new Set(chunks.map(c => c.id)).size).toBe(1);
    expect(chunks[0].choices[0].delta.role).toBe('assistant');
    const finish = chunks.find(c => c.choices[0]?.finish_reason);
    expect(finish.choices[0].finish_reason).toBe('stop');

    const last = chunks.at(-1);
    expect(last.choices).toEqual([]);
    const text = chunks.map(c => c.choices[0]?.delta?.content ?? '').join('');
    expect(last.usage.completion_tokens).toBe(Math.ceil(text.length / 4));
    expect(last.usage.prompt_tokens).toBeGreaterThan(0);
  });

  test('omits the usage chunk unless include_usage is set', async () => {
    const stream = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
    });
    for await (const chunk of stream) {
      expect(chunk.choices).toHaveLength(1);
      expect(chunk).not.toHaveProperty('usage');
    }
  });

  test('streams tool calls the SDK can assemble', async () => {
    const runner = openai.chat.completions.stream({
      model: 'gpt-4o-mini',
      tools: [weatherTool],
      messages: [{ role: 'user', content: 'weather in Algiers?' }],
    });
    const completion = await runner.finalChatCompletion();

    expect(completion.choices[0].finish_reason).toBe('tool_calls');
    const call = completion.choices[0].message.tool_calls[0];
    expect(call.function.name).toBe('get_weather');
    expect(JSON.parse(call.function.arguments)).toHaveProperty('city');
  });
});

describe('Responses API', () => {
  beforeEach(() => mockOpenAIResponse(true, { streamChunkDelay: 0 }));
  afterEach(() => stopMocking());

  test('creates a response with output_text and usage', async () => {
    const response = await openai.responses.create({ model: 'gpt-4o-mini', input: 'hello there' });

    expect(response.object).toBe('response');
    expect(response.status).toBe('completed');
    expect(response.model).toBe('gpt-4o-mini');
    expect(response.output_text.length).toBeGreaterThan(0);
    expect(response.usage.output_tokens).toBe(Math.ceil(response.output_text.length / 4));
    expect(response.usage.total_tokens).toBe(
      response.usage.input_tokens + response.usage.output_tokens,
    );
  });

  test('max_output_tokens makes the response incomplete', async () => {
    const response = await openai.responses.create({
      model: 'gpt-4o-mini',
      input: 'hello',
      max_output_tokens: 2,
    });
    expect(response.status).toBe('incomplete');
    expect(response.incomplete_details).toEqual({ reason: 'max_output_tokens' });
  });

  test('returns a function_call item when function tools are given', async () => {
    const response = await openai.responses.create({
      model: 'gpt-4o-mini',
      input: 'weather?',
      tools: [
        { type: 'function', name: 'get_weather', parameters: weatherTool.function.parameters },
      ],
    });
    const [item] = response.output;
    expect(item.type).toBe('function_call');
    expect(item.name).toBe('get_weather');
    expect(JSON.parse(item.arguments)).toHaveProperty('city');
  });

  test('streams semantic events ending in response.completed with usage', async () => {
    const stream = await openai.responses.create({
      model: 'gpt-4o-mini',
      input: 'hi',
      stream: true,
    });
    const events = [];
    for await (const event of stream) events.push(event);

    expect(events[0].type).toBe('response.created');
    const text = events
      .filter(e => e.type === 'response.output_text.delta')
      .map(e => e.delta)
      .join('');
    const completed = events.at(-1);
    expect(completed.type).toBe('response.completed');
    expect(completed.response.output[0].content[0].text).toBe(text);
    expect(completed.response.usage.output_tokens).toBe(Math.ceil(text.length / 4));
    expect(events.map(e => e.sequence_number)).toEqual(events.map((_, i) => i));
  });

  test('the SDK stream helper assembles the final response', async () => {
    const final = await openai.responses
      .stream({ model: 'gpt-4o-mini', input: 'hi' })
      .finalResponse();
    expect(final.output_text.length).toBeGreaterThan(0);
  });

  test('rejects a request without input', async () => {
    await expect(openai.responses.create({ model: 'gpt-4o-mini' })).rejects.toMatchObject({
      status: 400,
      param: 'input',
    });
  });

  test('fixed responses return the RESPONSE template', async () => {
    stopMocking();
    mockOpenAIResponse(true, { useFixedResponses: true });
    const response = await openai.responses.create({ model: 'gpt-4.1', input: 'hi' });
    expect(response.output_text).toBe('This is a consistent test response.');
    expect(response.model).toBe('gpt-4.1');
  });
});

describe('OpenAI-compatible base URLs', () => {
  afterEach(() => stopMocking());

  test('Ollama: host-only baseUrl matches the /v1 client path', async () => {
    mockOpenAIResponse(true, { baseUrl: 'http://localhost:11434' });
    const client = new OpenAI({ apiKey: 'x', baseURL: 'http://localhost:11434/v1', maxRetries: 0 });
    const response = await client.chat.completions.create({
      model: 'llama3',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(response.model).toBe('llama3');
  });

  test('baseUrl with a /v1 path', async () => {
    mockOpenAIResponse(true, { baseUrl: 'http://localhost:1234/v1' });
    const client = new OpenAI({ apiKey: 'x', baseURL: 'http://localhost:1234/v1', maxRetries: 0 });
    const response = await client.embeddings.create({
      model: 'text-embedding-3-small',
      input: 'hi',
    });
    expect(response.data[0].embedding).toHaveLength(1536);
  });

  test('Azure deployments path with api-version and no model', async () => {
    mockOpenAIResponse(true, { baseUrl: 'https://res.openai.azure.com' });
    const client = new AzureOpenAI({
      endpoint: 'https://res.openai.azure.com',
      apiKey: 'x',
      apiVersion: '2024-10-21',
      deployment: 'my-gpt4o',
      maxRetries: 0,
    });
    const response = await client.chat.completions.create({
      model: '',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(response.model).toBe('my-gpt4o');
  });
});

describe('Images', () => {
  beforeEach(() => mockOpenAIResponse(true));
  afterEach(() => stopMocking());

  test('DALL·E returns a working https URL with a default size', async () => {
    const response = await openai.images.generate({ prompt: 'cat' });
    expect(response.data[0].url).toBe('https://placehold.co/1024x1024.png');
  });

  test('b64_json decodes to a PNG', async () => {
    const response = await openai.images.generate({ prompt: 'cat', response_format: 'b64_json' });
    const bytes = Buffer.from(response.data[0].b64_json, 'base64');
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  });

  test('gpt-image models return base64 and token usage by quality', async () => {
    const response = await openai.images.generate({
      model: 'gpt-image-1',
      prompt: 'cat',
      quality: 'low',
      n: 2,
    });
    expect(response.data).toHaveLength(2);
    expect(response.data[0]).toHaveProperty('b64_json');
    expect(response.usage.output_tokens).toBe(544);
  });
});
