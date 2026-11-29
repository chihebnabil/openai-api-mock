import { faker } from './faker.js';

/** Rough OpenAI-style estimate: about 4 characters per token. */
export function estimateTextTokens(text) {
  if (text === undefined || text === null || text === '') return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

// Low-detail image inputs cost a flat 85 tokens.
const IMAGE_INPUT_TOKENS = 85;

function contentTokens(content) {
  if (typeof content === 'string') return estimateTextTokens(content);
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum, part) => {
    if (typeof part === 'string') return sum + estimateTextTokens(part);
    if (!part || typeof part !== 'object') return sum;
    if (typeof part.text === 'string') return sum + estimateTextTokens(part.text);
    if (part.type === 'image_url' || part.type === 'input_image') return sum + IMAGE_INPUT_TOKENS;
    return sum;
  }, 0);
}

/**
 * Estimate prompt tokens for a Chat Completions request: message text plus
 * the per-message overhead of the chat format, plus tool/function schemas.
 */
export function estimateChatPromptTokens(requestBody = {}) {
  const messages = Array.isArray(requestBody.messages) ? requestBody.messages : [];
  let tokens = 3; // every reply is primed with <|start|>assistant<|message|>
  for (const message of messages) {
    tokens += 4;
    tokens += contentTokens(message.content);
    if (message.name) tokens += 1;
    if (message.tool_calls) tokens += estimateTextTokens(JSON.stringify(message.tool_calls));
  }
  if (requestBody.tools) tokens += estimateTextTokens(JSON.stringify(requestBody.tools));
  if (requestBody.functions) tokens += estimateTextTokens(JSON.stringify(requestBody.functions));
  return tokens;
}

/** Estimate input tokens for a Responses API request. */
export function estimateResponsesInputTokens(requestBody = {}) {
  let tokens = estimateTextTokens(requestBody.instructions);
  const { input } = requestBody;
  if (typeof input === 'string') {
    tokens += estimateTextTokens(input) + 4;
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') tokens += estimateTextTokens(item);
      else if (item && typeof item === 'object') {
        tokens += 4 + contentTokens(item.content ?? item.output ?? item.arguments);
      }
    }
  }
  if (requestBody.tools) tokens += estimateTextTokens(JSON.stringify(requestBody.tools));
  return Math.max(1, tokens);
}

/**
 * Generate a short assistant reply. When `maxTokens` is set and the reply
 * would exceed it, the text is cut to fit and `truncated` is true, so the
 * caller can report finish_reason "length" like the real API does.
 */
export function generateReply(maxTokens) {
  const text = faker.lorem.sentences({ min: 1, max: 3 });
  if (!maxTokens || estimateTextTokens(text) <= maxTokens) {
    return { text, tokens: estimateTextTokens(text), truncated: false };
  }
  const cut = text.slice(0, Math.max(1, maxTokens * 4));
  return { text: cut, tokens: estimateTextTokens(cut), truncated: true };
}

/** Split text into stream deltas that join back into the original text. */
export function splitIntoDeltas(text) {
  return text.match(/\S+\s*/g) ?? [text];
}
