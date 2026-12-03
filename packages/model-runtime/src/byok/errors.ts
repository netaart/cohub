/**
 * How a token refresh ended, following CLIProxyAPI's refresh journal:
 * - `pre-send`: nothing reached the provider, so the refresh token is unchanged and can be retried.
 * - `rejected`: the provider refused the refresh token; only a new sign-in helps.
 * - `unknown`: the request may have reached the provider and rotated the token. Sending the old
 *   token again would be refresh-token reuse, which revokes the sign-in, so it is never retried.
 */
export type ByokRefreshOutcome = "pre-send" | "rejected" | "unknown";

export class ByokRefreshError extends Error {
  constructor(readonly outcome: ByokRefreshOutcome, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ByokRefreshError";
  }
}

/** The first error of type `type` in `error`'s cause chain. */
export function findCause<T extends Error>(error: unknown, type: abstract new (...args: never[]) => T): T | undefined {
  for (let current = error, depth = 0; current && depth < 8; depth += 1) {
    if (current instanceof type) return current;
    current = current instanceof Error ? current.cause : undefined;
  }
  return undefined;
}

/** A sign-in callback address the user can correct and submit again. */
export class ByokCallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ByokCallbackError";
  }
}
