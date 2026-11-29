import nock from 'nock';
import OpenAI from 'openai';
import { mockOpenAIResponse, stopMocking } from '../dist/index.js';

const env = { ...process.env };

describe('Activation and cleanup', () => {
  afterEach(() => {
    stopMocking();
    nock.cleanAll();
    process.env = { ...env };
  });

  test('does not mock when NODE_ENV is unset', () => {
    delete process.env.NODE_ENV;
    delete process.env.OPENAI_API_MOCK;
    expect(mockOpenAIResponse().isActive).toBe(false);
  });

  test('does not mock in production or test without force', () => {
    delete process.env.OPENAI_API_MOCK;
    process.env.NODE_ENV = 'production';
    expect(mockOpenAIResponse().isActive).toBe(false);
    process.env.NODE_ENV = 'test';
    expect(mockOpenAIResponse().isActive).toBe(false);
  });

  test('mocks when NODE_ENV is development', () => {
    delete process.env.OPENAI_API_MOCK;
    process.env.NODE_ENV = 'development';
    expect(mockOpenAIResponse().isActive).toBe(true);
  });

  test('OPENAI_API_MOCK turns mocking on or off explicitly', () => {
    process.env.NODE_ENV = 'production';
    process.env.OPENAI_API_MOCK = '1';
    expect(mockOpenAIResponse().isActive).toBe(true);
    stopMocking();
    process.env.NODE_ENV = 'development';
    process.env.OPENAI_API_MOCK = 'false';
    expect(mockOpenAIResponse().isActive).toBe(false);
  });

  test('force mocks regardless of environment', () => {
    process.env.NODE_ENV = 'production';
    expect(mockOpenAIResponse(true).isActive).toBe(true);
  });

  test('stopMocking keeps mocks the project set up with nock', async () => {
    nock('https://example.test').get('/mine').reply(200, { mine: true }).persist();
    mockOpenAIResponse(true);
    stopMocking();

    expect(nock.activeMocks()).toEqual(['GET https://example.test:443/mine']);
    const response = await fetch('https://example.test/mine');
    expect(await response.json()).toEqual({ mine: true });
  });

  test('stopMocking removes the OpenAI mocks', async () => {
    mockOpenAIResponse(true);
    stopMocking();
    expect(nock.activeMocks().filter(m => m.includes('api.openai.com'))).toEqual([]);
  });

  test('unmocked endpoints answer 404 with a clear message instead of reaching OpenAI', async () => {
    mockOpenAIResponse(true);
    const openai = new OpenAI({ apiKey: 'test-key', maxRetries: 0 });

    await expect(openai.models.list()).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining('GET /v1/models is not mocked'),
    });
  });

  test('custom endpoints take priority over the 404 fallback', async () => {
    const mock = mockOpenAIResponse(true);
    mock.addCustomEndpoint('GET', '/v1/models', () => [200, { object: 'list', data: [] }]);
    const openai = new OpenAI({ apiKey: 'test-key', maxRetries: 0 });

    const models = await openai.models.list();
    expect(models.data).toEqual([]);
  });

  test('errors follow the seed and carry OpenAI error fields', async () => {
    mockOpenAIResponse(true, { includeErrors: true, errorRate: 1 });
    const openai = new OpenAI({ apiKey: 'test-key', maxRetries: 0 });

    await expect(
      openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({ status: 429, code: 'rate_limit_exceeded', type: 'requests' });
  });

  test('error injection is reproducible with a seed', async () => {
    const run = async () => {
      mockOpenAIResponse(true, { includeErrors: true, errorRate: 0.5, seed: 7 });
      const openai = new OpenAI({ apiKey: 'test-key', maxRetries: 0 });
      const outcomes = [];
      for (let i = 0; i < 8; i++) {
        try {
          await openai.embeddings.create({ model: 'text-embedding-3-small', input: 'x' });
          outcomes.push('ok');
        } catch {
          outcomes.push('error');
        }
      }
      stopMocking();
      return outcomes;
    };

    expect(await run()).toEqual(await run());
  });
});
