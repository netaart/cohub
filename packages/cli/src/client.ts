import { CohubClient, CohubHttpClient, readRequestSourceFromEnv, type CohubClientOptions } from "@neta-art/cohub";
import { AuthRequiredError, clearAuthSession, readAuthSession, resolveAccessToken } from "./auth.js";
import { resolveLocalWorkspace } from "./runtime/local-workspace.js";

const clientOptions = (options?: { ignoreExecutionToken?: boolean }) => {
  const transientRefreshFailures = new Set<string>();
  return {
    getAccessToken: async (tokenOptions?: { forceRefresh?: boolean; rejectedToken?: string | null }) => {
      try {
        const token = await resolveAccessToken({
          forceRefresh: tokenOptions?.forceRefresh,
          ignoreExecutionToken: options?.ignoreExecutionToken,
        });
        if (transientRefreshFailures.size > 0 && (tokenOptions?.forceRefresh || !transientRefreshFailures.has(token))) {
          transientRefreshFailures.clear();
        }
        return token;
      } catch (error) {
        if (tokenOptions?.forceRefresh && !(error instanceof AuthRequiredError)) {
          const rejected = tokenOptions.rejectedToken ?? readAuthSession()?.accessToken;
          if (rejected) transientRefreshFailures.add(rejected);
        }
        throw error;
      }
    },
    localWorkspace: resolveLocalWorkspace,
    onUnauthorized: (context: Parameters<NonNullable<CohubClientOptions["onUnauthorized"]>>[0]) => {
      const usesStoredLogto = Boolean(options?.ignoreExecutionToken) || !process.env.COHUB_EXECUTION_TOKEN?.trim();
      const storedToken = readAuthSession()?.accessToken;
      if (!usesStoredLogto || !storedToken || !context.matchesRejectedToken(storedToken)) return;
      if (transientRefreshFailures.has(storedToken)) return;
      clearAuthSession(undefined, undefined, {
        reason: "unauthorized",
        status: 401,
        message: "API rejected the access token after refresh",
      });
    },
    requestSource: () =>
      readRequestSourceFromEnv(process.env as Record<string, string | undefined>, { via: "cli" }) ?? {
        via: "cli" as const,
      },
  };
};

export function createClient(options?: { ignoreExecutionToken?: boolean }): CohubHttpClient {
  return new CohubHttpClient(clientOptions(options));
}

/** A scoped principal, so its requests stay on the API that enforces the scope. */
export function createClientWithAccessToken(token: string): CohubHttpClient {
  return new CohubHttpClient({ ...clientOptions(), getAccessToken: () => token, localWorkspace: undefined });
}

export function createRealtimeClient(): CohubClient {
  return new CohubClient(clientOptions());
}
