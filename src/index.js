import nock from 'nock';
import { faker } from './utils/faker.js';
import { getChatResponse } from './chat.js';
import { createChatStream } from './chat.stream.js';
import { getImageResponse } from './image.js';
import {
  getEmbeddingResponse,
  getFixedEmbeddingResponse,
  validateEmbeddingRequest,
} from './embeddings.js';
import { createResponse, createResponseStream, validateResponsesRequest } from './responses.js';
import { apiError, rateLimitError, serverError } from './utils/errors.js';
import { createResponseTemplate, RESPONSE_TEMPLATES } from './utils/responseTemplates.js';

const OPEN_AI_BASE_URL = 'https://api.openai.com';
const CATCH_ALL_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// Every interceptor this module registered, so stopMocking() removes exactly
// these and leaves the host project's own nock mocks alone.
const ownInterceptors = new Set();

/**
 * Decide whether mocking should turn on. Mocking is opt-in: `force`, the
 * OPENAI_API_MOCK environment variable, or NODE_ENV=development. An unset
 * NODE_ENV does NOT count as development, so a production server that never
 * sets NODE_ENV can't end up serving fake AI responses.
 */
function shouldMock(force) {
  if (force) return true;
  const flag = process.env.OPENAI_API_MOCK;
  if (flag !== undefined && flag !== '') {
    return !['0', 'false', 'off', 'no'].includes(flag.trim().toLowerCase());
  }
  return process.env.NODE_ENV === 'development';
}

function parseBody(body) {
  if (typeof body !== 'string') return body ?? {};
  try {
    return JSON.parse(body);
  } catch {
    return {};
  }
}

function stripQuery(path) {
  const q = path.indexOf('?');
  return q === -1 ? path : path.slice(0, q);
}

/**
 * Match any path under the base URL that ends with the endpoint suffix. One
 * rule covers `/v1/chat/completions` (OpenAI, Ollama, LM Studio, vLLM),
 * `/chat/completions` (base URLs that already include /v1) and Azure's
 * `/openai/deployments/{name}/chat/completions?api-version=...`.
 */
function endpointMatcher(basePath, suffix) {
  return path => {
    const clean = stripQuery(path);
    return clean.startsWith(basePath) && clean.endsWith(suffix);
  };
}

/** Azure puts the deployment in the path and may omit `model` from the body. */
function modelFromPath(path) {
  const match = stripQuery(path).match(/\/deployments\/([^/]+)\//);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/**
 * Mock OpenAI API responses
 * @param {boolean} force - Mock regardless of environment
 * @param {Object} options - Additional configuration options
 * @returns {Object} An object with control methods for the mocks
 */
export function mockOpenAIResponse(force = false, options = {}) {
  const {
    includeErrors = false,
    errorRate = 0.05,
    latency = 0,
    streamChunkDelay = 20,
    logRequests = false,
    seed = null,
    useFixedResponses = false,
    baseUrl = OPEN_AI_BASE_URL,
  } = options;

  if (seed !== null) {
    faker.seed(seed);
    if (logRequests) console.log(`[openai-api-mock] Using seed for consistent outputs: ${seed}`);
  }

  if (!shouldMock(force)) {
    if (logRequests) {
      console.log(
        '[openai-api-mock] Not mocking: pass force=true, set OPENAI_API_MOCK=1 or NODE_ENV=development.',
      );
    }
    return { isActive: false, stopMocking };
  }

  const url = new URL(baseUrl);
  const origin = url.origin;
  const basePath = url.pathname.replace(/\/+$/, '');
  let catchAll = [];

  if (logRequests) console.log(`[openai-api-mock] Mocking requests to: ${origin}${basePath}`);

  const register = interceptor => {
    ownInterceptors.add(interceptor);
    return interceptor;
  };

  const shouldFail = () =>
    includeErrors && (errorRate >= 1 || faker.number.float({ min: 0, max: 1 }) < errorRate);

  /** Register a POST handler for an endpoint suffix with shared logging and error handling. */
  const handle = (suffix, label, handler) => {
    const interceptor = nock(origin).persist().post(endpointMatcher(basePath, suffix));
    register(interceptor);
    interceptor.delay(latency).reply(function (uri, rawBody) {
      const body = parseBody(rawBody);
      if (logRequests)
        console.log(`[openai-api-mock] ${label} request:`, JSON.stringify(body, null, 2));
      try {
        return handler(uri, body);
      } catch (error) {
        console.error(`[openai-api-mock] Error processing ${label} request:`, error);
        return serverError();
      }
    });
  };

  handle('/chat/completions', 'Chat', (uri, body) => {
    const model = body.model || modelFromPath(uri);
    if (!model) {
      return apiError(400, "Missing required parameter: 'model'.", {
        code: 'missing_required_parameter',
        param: 'model',
      });
    }
    if (!Array.isArray(body.messages)) {
      return apiError(400, "Missing required parameter: 'messages'.", {
        code: 'missing_required_parameter',
        param: 'messages',
      });
    }
    const request = { ...body, model };
    if (shouldFail()) return rateLimitError();

    if (request.stream === true) {
      return [
        200,
        createChatStream(request, { chunkDelay: streamChunkDelay }),
        { 'Content-Type': 'text/event-stream' },
      ];
    }

    if (useFixedResponses) {
      const type = request.tools
        ? 'TOOL_CALL'
        : request.functions
          ? 'FUNCTION_CALL'
          : 'SIMPLE_CHAT';
      return [200, createResponseTemplate(type, { model })];
    }

    return [200, getChatResponse(request)];
  });

  handle('/responses', 'Responses', (uri, body) => {
    const request = { ...body, model: body.model || modelFromPath(uri) };
    const invalid = validateResponsesRequest(request);
    if (invalid) return invalid;
    if (shouldFail()) return rateLimitError();

    if (request.stream === true) {
      return [
        200,
        createResponseStream(request, { chunkDelay: streamChunkDelay }),
        { 'Content-Type': 'text/event-stream' },
      ];
    }

    if (useFixedResponses) {
      return [200, createResponseTemplate('RESPONSE', { model: request.model })];
    }

    return [200, createResponse(request)];
  });

  handle('/images/generations', 'Image', (uri, body) => {
    if (!body.prompt) {
      return apiError(400, "Missing required parameter: 'prompt'.", {
        code: 'missing_required_parameter',
        param: 'prompt',
      });
    }
    if (shouldFail()) {
      return apiError(400, 'Your request was rejected as a result of our safety system.', {
        type: 'image_generation_user_error',
        code: 'content_policy_violation',
      });
    }
    if (useFixedResponses) return [200, createResponseTemplate('IMAGE_GENERATION')];
    return [200, getImageResponse(body)];
  });

  handle('/embeddings', 'Embeddings', (uri, body) => {
    const request = { ...body, model: body.model || modelFromPath(uri) };
    const validationError = validateEmbeddingRequest(request);
    if (validationError) return validationError;
    if (shouldFail()) return rateLimitError();
    if (useFixedResponses) {
      return [200, getFixedEmbeddingResponse(request, createResponseTemplate('EMBEDDING'))];
    }
    return [200, getEmbeddingResponse(request)];
  });

  /**
   * Anything else under the base URL answers 404 with a clear message, so an
   * unmocked endpoint never reaches the real API (and never bills you) and
   * never surfaces as an opaque "Connection error". Registered last; nock
   * tries interceptors in registration order.
   */
  const addCatchAll = () => {
    catchAll = CATCH_ALL_METHODS.map(method => {
      const interceptor = nock(origin)
        .persist()
        .intercept(path => stripQuery(path).startsWith(basePath), method);
      register(interceptor);
      interceptor.reply(404, uri => ({
        error: {
          message: `openai-api-mock: ${method} ${stripQuery(uri)} is not mocked. Add it with mock.addCustomEndpoint().`,
          type: 'invalid_request_error',
          param: null,
          code: 'unknown_url',
        },
      }));
      return interceptor;
    });
  };

  const removeCatchAll = () => {
    for (const interceptor of catchAll) {
      nock.removeInterceptor(interceptor);
      ownInterceptors.delete(interceptor);
    }
    catchAll = [];
  };

  addCatchAll();

  return {
    isActive: true,
    stopMocking,

    /** Reseed for deterministic outputs from here on. */
    setSeed(newSeed) {
      faker.seed(newSeed);
      if (logRequests) console.log(`[openai-api-mock] Seed updated to: ${newSeed}`);
    },

    /** Go back to random outputs. */
    resetSeed() {
      faker.seed();
      if (logRequests) console.log(`[openai-api-mock] Seed reset - using random values`);
    },

    getResponseTemplates() {
      return RESPONSE_TEMPLATES;
    },

    createResponseTemplate,

    /**
     * Mock an extra endpoint on the configured base URL.
     * @param {string} method - HTTP method (e.g. 'GET', 'POST')
     * @param {string} path - Path on the base URL's origin (e.g. '/v1/models')
     * @param {Function} handler - (uri, body) => [statusCode, responseBody]
     */
    addCustomEndpoint(method, path, handler) {
      removeCatchAll(); // keep the 404 fallback behind the new endpoint
      const interceptor = nock(origin).persist().intercept(path, method.toUpperCase());
      register(interceptor);
      interceptor.reply(handler);
      addCatchAll();
    },
  };
}

/**
 * Remove every mock this module registered. Mocks the host project set up
 * with nock directly are left in place.
 */
export function stopMocking() {
  for (const interceptor of ownInterceptors) {
    nock.removeInterceptor(interceptor);
  }
  ownInterceptors.clear();
}
