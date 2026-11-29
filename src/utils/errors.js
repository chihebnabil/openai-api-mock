/**
 * OpenAI-shaped error bodies. The official SDKs read `type`, `code` and
 * `param`, so every error the mock returns carries all four fields.
 */
export function apiError(
  status,
  message,
  { type = 'invalid_request_error', code = null, param = null } = {},
) {
  return [status, { error: { message, type, param, code } }];
}

export function rateLimitError() {
  return apiError(429, 'Rate limit reached for requests (simulated by openai-api-mock).', {
    type: 'requests',
    code: 'rate_limit_exceeded',
  });
}

export function serverError() {
  return apiError(500, 'Internal server error in openai-api-mock.', { type: 'server_error' });
}
