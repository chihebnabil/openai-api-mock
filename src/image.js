import { faker } from './utils/faker.js';
import { estimateTextTokens } from './utils/tokens.js';

const DEFAULT_SIZE = '1024x1024';

// A 1x1 transparent PNG, so b64_json responses decode to a real image.
export const PLACEHOLDER_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// Output tokens gpt-image models bill per image, by quality, for a square image.
const GPT_IMAGE_OUTPUT_TOKENS = { low: 272, medium: 1056, high: 4160, auto: 1056 };

function isGptImageModel(model) {
  return typeof model === 'string' && model.startsWith('gpt-image');
}

export function getImageResponse(requestBody) {
  const n = requestBody.n || 1;
  const size = requestBody.size && requestBody.size !== 'auto' ? requestBody.size : DEFAULT_SIZE;
  const gptImage = isGptImageModel(requestBody.model);
  // gpt-image models only return base64; DALL·E returns URLs unless asked otherwise.
  const asBase64 = gptImage || requestBody.response_format === 'b64_json';

  const data = [];
  for (let i = 0; i < n; i++) {
    const image = asBase64
      ? { b64_json: PLACEHOLDER_PNG_BASE64 }
      : { url: `https://placehold.co/${size}.png` };
    if (!gptImage) image.revised_prompt = faker.lorem.sentence();
    data.push(image);
  }

  const response = { created: Math.floor(Date.now() / 1000), data };

  if (gptImage) {
    const inputTokens = estimateTextTokens(requestBody.prompt);
    const outputTokens =
      (GPT_IMAGE_OUTPUT_TOKENS[requestBody.quality] ?? GPT_IMAGE_OUTPUT_TOKENS.auto) * n;
    response.usage = {
      input_tokens: inputTokens,
      input_tokens_details: { text_tokens: inputTokens, image_tokens: 0 },
      output_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
    };
  }

  return response;
}
