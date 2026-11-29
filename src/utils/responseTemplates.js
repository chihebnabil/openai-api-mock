/**
 * Predefined response templates for consistent testing
 */

import { deterministicVector } from './vectorUtils.js';

export const RESPONSE_TEMPLATES = {
  SIMPLE_CHAT: {
    choices: [
      {
        finish_reason: 'stop',
        index: 0,
        message: {
          content: 'This is a consistent test response.',
          role: 'assistant',
        },
        logprobs: null,
      },
    ],
    created: 1640995200,
    id: 'chatcmpl-test123456789',
    model: 'gpt-4o-mini',
    object: 'chat.completion',
    usage: {
      completion_tokens: 10,
      prompt_tokens: 20,
      total_tokens: 30,
    },
  },

  FUNCTION_CALL: {
    id: 'chatcmpl-test123456789',
    object: 'chat.completion',
    created: 1640995200,
    model: 'gpt-4o-mini',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          function_call: {
            name: 'test_function',
            arguments: '{"param1": "test_value", "param2": 42}',
          },
        },
        finish_reason: 'function_call',
      },
    ],
    usage: {
      prompt_tokens: 81,
      completion_tokens: 19,
      total_tokens: 100,
    },
  },

  TOOL_CALL: {
    id: 'chatcmpl-test123456789',
    object: 'chat.completion',
    created: 1640995200,
    model: 'gpt-4o-mini',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_test123456789',
              type: 'function',
              function: {
                name: 'test_function',
                arguments: '{"param1": "test_value", "param2": 42}',
              },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
    usage: {
      prompt_tokens: 81,
      completion_tokens: 19,
      total_tokens: 100,
    },
  },

  RESPONSE: {
    id: 'resp_test123456789',
    object: 'response',
    created_at: 1640995200,
    status: 'completed',
    error: null,
    incomplete_details: null,
    model: 'gpt-4o-mini',
    output: [
      {
        type: 'message',
        id: 'msg_test123456789',
        status: 'completed',
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text: 'This is a consistent test response.',
            annotations: [],
            logprobs: [],
          },
        ],
      },
    ],
    parallel_tool_calls: true,
    tool_choice: 'auto',
    tools: [],
    usage: {
      input_tokens: 20,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 10,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 30,
    },
    metadata: {},
  },

  IMAGE_GENERATION: {
    created: 1640995200,
    data: [
      {
        url: 'https://example.com/test-image.png',
      },
    ],
  },

  EMBEDDING: {
    object: 'list',
    model: 'text-embedding-3-small',
    data: [
      {
        object: 'embedding',
        index: 0,
        embedding: deterministicVector('openai-api-mock:EMBEDDING_TEMPLATE', 1536),
      },
    ],
    usage: {
      prompt_tokens: 5,
      total_tokens: 5,
    },
  },
};

/**
 * Create a response template with custom values
 * @param {string} templateType - Type of template to use
 * @param {Object} overrides - Values to override in the template
 * @returns {Object} Response template with overrides applied
 */
export function createResponseTemplate(templateType, overrides = {}) {
  const template = RESPONSE_TEMPLATES[templateType];
  if (!template) {
    throw new Error(`Unknown template type: ${templateType}`);
  }

  return deepMerge(template, overrides);
}

/**
 * Deep merge utility function
 * @param {Object} target - Target object
 * @param {Object} source - Source object
 * @returns {Object} Merged object
 */
function deepMerge(target, source) {
  const result = { ...target };

  for (const key in source) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      result[key] = deepMerge(result[key] || {}, source[key]);
    } else {
      result[key] = source[key];
    }
  }

  return result;
}
