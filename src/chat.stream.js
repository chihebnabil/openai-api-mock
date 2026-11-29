import { createChatStreamChunks } from './utils/responseGenerators.js';
import { framesToStream } from './utils/sse.js';

export function createChatStream(requestBody, { chunkDelay = 0 } = {}) {
  const frames = createChatStreamChunks(requestBody).map(
    chunk => `data: ${JSON.stringify(chunk)}\n\n`,
  );
  frames.push('data: [DONE]\n\n');
  return framesToStream(frames, chunkDelay);
}
