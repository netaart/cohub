import { RELAY_CALLBACK_AUDIENCE, RELAY_CALLBACK_HEADER } from "@cohub/protocol/relay";
import { SignJWT } from "jose";
import { signingKey } from "./auth.js";
import type { Env } from "./index.js";

const ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;

/**
 * Tells the API what happened to a machine's connection. Answers the API's status, or 0 when it could not
 * be reached; a 5xx or a network failure is retried, since a lost `disconnected` leaves Spaces looking served.
 * File events are tried once: they are best effort, and retrying them would hold up the reports queued behind.
 */
export async function reportToApi(env: Env, machineId: string, event: string, body: Record<string, unknown>): Promise<number> {
  const attempts = event === "events" ? 1 : ATTEMPTS;
  if (!env.API_URL || !env.RELAY_TOKEN_SECRET) return 0;
  const url = new URL(`/api/machines/relay/${event}`, env.API_URL);
  for (let attempt = 1; ; attempt += 1) {
    const token = await new SignJWT({ kind: "relay" })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(machineId)
      .setAudience(RELAY_CALLBACK_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(signingKey(env.RELAY_TOKEN_SECRET));
    const status = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", [RELAY_CALLBACK_HEADER]: token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).then((response) => response.status, () => 0);
    if ((status > 0 && status < 500) || attempt >= attempts) {
      if (status === 0 || status >= 400) console.warn(JSON.stringify({ message: "relay report failed", machineId, event, status }));
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
  }
}
