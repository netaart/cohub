import type { ConnectionErrorCode } from "@cohub/protocol";

export class ConnectionError extends Error {
  readonly retryAfterSec?: number;
  readonly scopes?: string[];

  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 502 | 503,
    readonly code: ConnectionErrorCode,
    message: string,
    options: { retryAfterSec?: number; scopes?: string[] } = {},
  ) {
    super(message);
    this.retryAfterSec = options.retryAfterSec;
    this.scopes = options.scopes;
    this.name = "ConnectionError";
  }
}
