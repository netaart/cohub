import type { ConnectionErrorCode } from "@cohub/protocol";

export class ConnectionError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 502 | 503,
    readonly code: ConnectionErrorCode,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "ConnectionError";
  }
}
