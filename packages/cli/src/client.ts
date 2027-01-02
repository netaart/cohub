import { CohubClient, CohubHttpClient, readRequestSourceFromEnv, type CohubClientOptions } from "@neta-art/cohub";
import { isSignedOut, resolveAccessToken } from "./auth.js";
import { resolveLocalWorkspace } from "./runtime/local-workspace.js";

type TokenRequest = Parameters<NonNullable<CohubClientOptions["getAccessToken"]>>[0];
type UnauthorizedContext = Parameters<NonNullable<CohubClientOptions["onUnauthorized"]>>[0];

type ClientOptions = {
  ignoreExecutionToken?: boolean;
  allowAnonymous?: boolean;
};

const clientOptions = (options?: ClientOptions) => {
  let failedRefresh: { rejectedToken: string | null; error: unknown } | null = null;
  return {
    getAccessToken: async ({ forceRefresh = false, rejectedToken = null }: TokenRequest = {}) => {
      if (options?.allowAnonymous && isSignedOut()) return null;
      try {
        return await resolveAccessToken({ forceRefresh, ignoreExecutionToken: options?.ignoreExecutionToken });
      } catch (error) {
        if (forceRefresh) failedRefresh = { rejectedToken, error };
        throw error;
      }
    },
    uploads: { concurrency: 4 },
    localWorkspace: resolveLocalWorkspace,
    onUnauthorized: ({ matchesRejectedToken }: UnauthorizedContext) => {
      if (failedRefresh && matchesRejectedToken(failedRefresh.rejectedToken)) throw failedRefresh.error;
    },
    requestSource: () =>
      readRequestSourceFromEnv(process.env as Record<string, string | undefined>, { via: "cli" }) ?? {
        via: "cli" as const,
      },
  };
};

export function createClient(options?: ClientOptions): CohubHttpClient {
  return new CohubHttpClient(clientOptions(options));
}

/** A scoped principal, so its requests stay on the API that enforces the scope. */
export function createClientWithAccessToken(token: string): CohubHttpClient {
  return new CohubHttpClient({ ...clientOptions(), getAccessToken: () => token, localWorkspace: undefined });
}

export function createRealtimeClient(): CohubClient {
  return new CohubClient(clientOptions());
}
