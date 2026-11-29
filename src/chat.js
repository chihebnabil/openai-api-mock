import {
  createDefaultResponse,
  createFunctionCallingResponse,
  wantsToolCall,
} from './utils/responseGenerators.js';

export function getChatResponse(requestBody) {
  const created = Math.floor(Date.now() / 1000);

  if (wantsToolCall(requestBody)) {
    return createFunctionCallingResponse(requestBody, created);
  }

  return createDefaultResponse(created, requestBody);
}
