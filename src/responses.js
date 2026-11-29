import { faker } from './utils/faker.js';
import { apiError } from './utils/errors.js';
import { generateArgumentsFromSchema } from './utils/fakeDataGenerators.js';
import { DEFAULT_MODEL } from './utils/responseGenerators.js';
import { framesToStream } from './utils/sse.js';
import {
  estimateResponsesInputTokens,
  estimateTextTokens,
  generateReply,
  splitIntoDeltas,
} from './utils/tokens.js';

const hexId = prefix =>
  `${prefix}_${faker.string.hexadecimal({ length: 48, casing: 'lower', prefix: '' })}`;

/** Validate a Responses API request. Returns null when valid. */
export function validateResponsesRequest(requestBody) {
  if (!requestBody.model || typeof requestBody.model !== 'string') {
    return apiError(400, "Missing required parameter: 'model'.", {
      code: 'missing_required_parameter',
      param: 'model',
    });
  }
  if (requestBody.input === undefined && !requestBody.previous_response_id) {
    return apiError(400, "Missing required parameter: 'input'.", {
      code: 'missing_required_parameter',
      param: 'input',
    });
  }
  return null;
}

function functionTools(requestBody) {
  return (requestBody.tools ?? []).filter(tool => tool?.type === 'function' && tool.name);
}

function pickFunctionTool(requestBody) {
  const tools = functionTools(requestBody);
  if (tools.length === 0 || requestBody.tool_choice === 'none') return null;
  const named = requestBody.tool_choice?.name;
  return tools.find(tool => tool.name === named) ?? tools[0];
}

/**
 * Build the output items and token counts for a request. Everything random
 * is drawn here, once, so streamed and non-streamed runs with the same seed
 * produce the same content.
 */
function buildOutput(requestBody) {
  const tool = pickFunctionTool(requestBody);

  if (tool) {
    const args = generateArgumentsFromSchema(tool.parameters);
    const item = {
      type: 'function_call',
      id: hexId('fc'),
      call_id: `call_${faker.string.alphanumeric(24)}`,
      name: tool.name,
      arguments: args,
      status: 'completed',
    };
    return { items: [item], outputTokens: estimateTextTokens(tool.name + args), truncated: false };
  }

  const reply = generateReply(requestBody.max_output_tokens);
  const item = {
    type: 'message',
    id: hexId('msg'),
    status: reply.truncated ? 'incomplete' : 'completed',
    role: 'assistant',
    content: [{ type: 'output_text', text: reply.text, annotations: [], logprobs: [] }],
  };
  return {
    items: [item],
    outputTokens: reply.tokens,
    truncated: reply.truncated,
    text: reply.text,
  };
}

function responseEnvelope(requestBody, { id, createdAt, status, output, usage, truncated }) {
  return {
    id,
    object: 'response',
    created_at: createdAt,
    status,
    background: false,
    error: null,
    incomplete_details: truncated ? { reason: 'max_output_tokens' } : null,
    instructions: requestBody.instructions ?? null,
    max_output_tokens: requestBody.max_output_tokens ?? null,
    model: requestBody.model || DEFAULT_MODEL,
    output,
    parallel_tool_calls: requestBody.parallel_tool_calls ?? true,
    previous_response_id: requestBody.previous_response_id ?? null,
    reasoning: { effort: requestBody.reasoning?.effort ?? null, summary: null },
    store: requestBody.store ?? true,
    temperature: requestBody.temperature ?? 1,
    text: requestBody.text ?? { format: { type: 'text' } },
    tool_choice: requestBody.tool_choice ?? 'auto',
    tools: requestBody.tools ?? [],
    top_p: requestBody.top_p ?? 1,
    truncation: requestBody.truncation ?? 'disabled',
    usage,
    user: requestBody.user ?? null,
    metadata: requestBody.metadata ?? {},
  };
}

function usageFor(requestBody, outputTokens) {
  const inputTokens = estimateResponsesInputTokens(requestBody);
  return {
    input_tokens: inputTokens,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: outputTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: inputTokens + outputTokens,
  };
}

/** A complete (non-streamed) Responses API response. */
export function createResponse(requestBody) {
  const { items, outputTokens, truncated } = buildOutput(requestBody);
  return responseEnvelope(requestBody, {
    id: hexId('resp'),
    createdAt: Math.floor(Date.now() / 1000),
    status: truncated ? 'incomplete' : 'completed',
    output: items,
    usage: usageFor(requestBody, outputTokens),
    truncated,
  });
}

/**
 * A streamed Responses API response, as the semantic SSE events the
 * official SDKs parse: response.created ... response.completed.
 */
export function createResponseStream(requestBody, { chunkDelay = 0 } = {}) {
  const id = hexId('resp');
  const createdAt = Math.floor(Date.now() / 1000);
  const { items, outputTokens, truncated } = buildOutput(requestBody);
  const item = items[0];
  const finalStatus = truncated ? 'incomplete' : 'completed';
  const envelope = (status, output, usage) =>
    responseEnvelope(requestBody, {
      id,
      createdAt,
      status,
      output,
      usage,
      truncated: status === 'incomplete',
    });

  let sequence = 0;
  const frames = [];
  const emit = (type, payload) => {
    const data = { type, sequence_number: sequence++, ...payload };
    frames.push(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  emit('response.created', { response: envelope('in_progress', [], null) });
  emit('response.in_progress', { response: envelope('in_progress', [], null) });

  if (item.type === 'function_call') {
    emit('response.output_item.added', {
      output_index: 0,
      item: { ...item, arguments: '', status: 'in_progress' },
    });
    for (const piece of item.arguments.match(/.{1,16}/gs) ?? []) {
      emit('response.function_call_arguments.delta', {
        item_id: item.id,
        output_index: 0,
        delta: piece,
      });
    }
    emit('response.function_call_arguments.done', {
      item_id: item.id,
      output_index: 0,
      name: item.name,
      arguments: item.arguments,
    });
  } else {
    const part = item.content[0];
    emit('response.output_item.added', {
      output_index: 0,
      item: { ...item, status: 'in_progress', content: [] },
    });
    emit('response.content_part.added', {
      item_id: item.id,
      output_index: 0,
      content_index: 0,
      part: { ...part, text: '' },
    });
    for (const delta of splitIntoDeltas(part.text)) {
      emit('response.output_text.delta', {
        item_id: item.id,
        output_index: 0,
        content_index: 0,
        delta,
        logprobs: [],
      });
    }
    emit('response.output_text.done', {
      item_id: item.id,
      output_index: 0,
      content_index: 0,
      text: part.text,
      logprobs: [],
    });
    emit('response.content_part.done', {
      item_id: item.id,
      output_index: 0,
      content_index: 0,
      part,
    });
  }

  emit('response.output_item.done', { output_index: 0, item });
  emit(truncated ? 'response.incomplete' : 'response.completed', {
    response: envelope(finalStatus, items, usageFor(requestBody, outputTokens)),
  });

  return framesToStream(frames, chunkDelay);
}
