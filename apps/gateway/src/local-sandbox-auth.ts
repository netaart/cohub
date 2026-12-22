import { AuthorizationError, verifyUserAccessToken } from "@cohub/identity";
import { gatewayConfig } from "./config.js";

export const LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE = "access token is invalid or expired";

export type LocalSandboxTokenCheck =
  | { ok: true }
  | { ok: false; status: number; message: string };

export const describeLocalSandboxTokenFailure = (error: unknown): Extract<LocalSandboxTokenCheck, { ok: false }> => {
  const status = error instanceof AuthorizationError ? error.status : 401;
  if (status === 403) return { ok: false, status: 403, message: "forbidden" };
  return { ok: false, status: 401, message: LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE };
};

/** A machine's token, which only the API can check; the claim is read here just to skip the user check. */
export function isMachineRuntimeToken(token: string): boolean {
  try {
    return (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { typ?: unknown } | null)?.typ === "machine_runtime";
  } catch {
    return false;
  }
}

// Reject expired or invalid user tokens on the gateway so leftover local
// runners do not hammer API /internal/gateway/local-sandbox/authorize.
export const verifyLocalSandboxAccessToken = async (token: string): Promise<LocalSandboxTokenCheck> => {
  try {
    await verifyUserAccessToken({ token, logtoEndpoint: gatewayConfig.logtoEndpoint });
    return { ok: true };
  } catch (error) {
    return describeLocalSandboxTokenFailure(error);
  }
};

export const relayAuthClose = (status: number): { code: number; reason: string } => {
  if (status >= 500) return { code: 1011, reason: "authorization unavailable" };
  if (status === 401) return { code: 4401, reason: "unauthorized" };
  return { code: 4403, reason: "forbidden" };
};
