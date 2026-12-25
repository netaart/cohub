import type { ConnectionErrorCode, ConnectionUpstreamError } from "@cohub/protocol";

export class ConnectionError extends Error {
  readonly retryAfterSec?: number;
  readonly scopes?: string[];
  readonly upstream?: ConnectionUpstreamError;

  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 502 | 503,
    readonly code: ConnectionErrorCode,
    message: string,
    options: { retryAfterSec?: number; scopes?: string[]; upstream?: ConnectionUpstreamError } = {},
  ) {
    super(message);
    this.retryAfterSec = options.retryAfterSec;
    this.scopes = options.scopes;
    this.upstream = options.upstream;
    this.name = "ConnectionError";
  }
}
