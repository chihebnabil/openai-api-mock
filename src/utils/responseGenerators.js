import { faker } from './faker.js';
import { generateArgumentsFromSchema } from './fakeDataGenerators.js';
import {
  estimateChatPromptTokens,
  estimateTextTokens,
  generateReply,
  splitIntoDeltas,
} from './tokens.js';

export const DEFAULT_MODEL = 'gpt-4o-mini';

export function chatCompletionId() {
  return `chatcmpl-${faker.string.alphanumeric(29)}`;
}

export function toolCallId() {
  return `call_${faker.string.alphanumeric(24)}`;
}

function maxCompletionTokens(requestBody) {
  return requestBody.max_completion_tokens ?? requestBody.max_tokens ?? undefined;
}

function usageFor(requestBody, completionTokens) {
  const promptTokens = estimateChatPromptTokens(requestBody);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
  };
}

/** The tool the model "chose": the one tool_choice names, else the first. */
function pickTool(requestBody) {
  const named = requestBody.tool_choice?.function?.name;
  const tools = requestBody.tools ?? [];
  return tools.find(t => t.function?.name === named) ?? tools[0];
}

function pickFunction(requestBody) {
  const named = requestBody.function_call?.name;
  const fns = requestBody.functions ?? [];
  return fns.find(f => f.name === named) ?? fns[0];
}

/**
 * Whether this request should be answered with a tool or function call.
 * `tool_choice: "none"` / `function_call: "none"` force a text reply.
 */
export function wantsToolCall(requestBody) {
  if (Array.isArray(requestBody.tools) && requestBody.tools.length > 0) {
    return requestBody.tool_choice !== 'none';
  }
  if (Array.isArray(requestBody.functions) && requestBody.functions.length > 0) {
    return requestBody.function_call !== 'none';
  }
  return false;
}

export function createDefaultResponse(created, requestBody = {}) {
  const reply = generateReply(maxCompletionTokens(requestBody));

  return {
    id: chatCompletionId(),
    object: 'chat.completion',
    created,
    model: requestBody.model || DEFAULT_MODEL,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: reply.text, refusal: null },
        logprobs: null,
        finish_reason: reply.truncated ? 'length' : 'stop',
      },
    ],
    usage: usageFor(requestBody, reply.tokens),
    system_fingerprint: null,
  };
}

export function createFunctionCallingResponse(requestBody, created) {
  const isTool = Array.isArray(requestBody.tools) && requestBody.tools.length > 0;
  const message = { role: 'assistant', content: null, refusal: null };
  let completionText;

  if (isTool) {
    const tool = pickTool(requestBody);
    const call = createToolCallObject(tool);
    message.tool_calls = [call];
    completionText = call.function.name + call.function.arguments;
  } else {
    const fn = createFunctionCallObject(pickFunction(requestBody));
    message.function_call = fn;
    completionText = fn.name + fn.arguments;
  }

  return {
    id: chatCompletionId(),
    object: 'chat.completion',
    created,
    model: requestBody.model || DEFAULT_MODEL,
    choices: [
      {
        index: 0,
        message,
        logprobs: null,
        finish_reason: isTool ? 'tool_calls' : 'function_call',
      },
    ],
    usage: usageFor(requestBody, estimateTextTokens(completionText)),
    system_fingerprint: null,
  };
}

export function createToolCallObject(tool) {
  return {
    id: toolCallId(),
    type: 'function',
    function: {
      name: tool.function.name,
      arguments: generateArgumentsFromSchema(tool.function.parameters),
    },
  };
}

export function createFunctionCallObject(fn) {
  return {
    name: fn.name,
    arguments: generateArgumentsFromSchema(fn.parameters),
  };
}

/**
 * Build every chunk of a streamed chat completion up front, so seeded runs
 * stay deterministic however the chunks are later timed.
 *
 * Matches the real stream: one id for every chunk, the role in the first
 * delta, content (or tool-call argument) deltas, a final chunk carrying
 * finish_reason, and, when `stream_options.include_usage` is set, a last
 * chunk with empty `choices` and the token usage.
 */
export function createChatStreamChunks(requestBody = {}) {
  const id = chatCompletionId();
  const created = Math.floor(Date.now() / 1000);
  const model = requestBody.model || DEFAULT_MODEL;
  const includeUsage = requestBody.stream_options?.include_usage === true;

  const chunk = (delta, finishReason = null) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    system_fingerprint: null,
    choices: [{ index: 0, delta, logprobs: null, finish_reason: finishReason }],
    ...(includeUsage ? { usage: null } : {}),
  });

  const chunks = [];
  let completionText;
  let finishReason;

  if (wantsToolCall(requestBody) && requestBody.tools) {
    const call = createToolCallObject(pickTool(requestBody));
    chunks.push(
      chunk({
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            index: 0,
            id: call.id,
            type: 'function',
            function: { name: call.function.name, arguments: '' },
          },
        ],
      }),
    );
    for (const piece of call.function.arguments.match(/.{1,16}/gs) ?? []) {
      chunks.push(chunk({ tool_calls: [{ index: 0, function: { arguments: piece } }] }));
    }
    completionText = call.function.name + call.function.arguments;
    finishReason = 'tool_calls';
  } else if (wantsToolCall(requestBody)) {
    const fn = createFunctionCallObject(pickFunction(requestBody));
    chunks.push(
      chunk({ role: 'assistant', content: null, function_call: { name: fn.name, arguments: '' } }),
    );
    for (const piece of fn.arguments.match(/.{1,16}/gs) ?? []) {
      chunks.push(chunk({ function_call: { arguments: piece } }));
    }
    completionText = fn.name + fn.arguments;
    finishReason = 'function_call';
  } else {
    const reply = generateReply(maxCompletionTokens(requestBody));
    chunks.push(chunk({ role: 'assistant', content: '', refusal: null }));
    for (const piece of splitIntoDeltas(reply.text)) {
      chunks.push(chunk({ content: piece }));
    }
    completionText = reply.text;
    finishReason = reply.truncated ? 'length' : 'stop';
  }

  chunks.push(chunk({}, finishReason));

  if (includeUsage) {
    chunks.push({
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      system_fingerprint: null,
      choices: [],
      usage: usageFor(requestBody, estimateTextTokens(completionText)),
    });
  }

  return chunks;
}
