import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class AppError extends Error {
  constructor(readonly status: ContentfulStatusCode, readonly code: string, message = 'Request failed.', readonly reason = code) {
    super(message);
  }
}
