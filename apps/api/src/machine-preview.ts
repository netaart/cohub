import { randomUUID } from "node:crypto";
import { spaceSandboxes } from "@cohub/db";
import { signRelayToken, type RelayConfig } from "@cohub/sandbox-client";
import { eq } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { PREVIEW_SESSION_TTL_SECONDS } from "./preview-sessions.js";

/**
 * Each port preview gets its own origin: apps expect to own the root path and must not share storage.
 * `p-<uuid>-relay.example.org` sits beside the relay, so `*.example.org` DNS and TLS cover it.
 */
export function relayPortPreview(relay: RelayConfig, userId: string, machineId: string, port: number) {
  const url = new URL(relay.url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  url.hostname = `p-${randomUUID()}${local ? ".localhost" : `-${url.hostname}`}`;
  if (!url.hostname.startsWith("p-")) throw new Error("RELAY_URL needs a DNS hostname");
  const { token } = signRelayToken(relay.secret, {
    kind: "preview", sub: userId, mid: machineId, host: url.host, target: { port },
  }, PREVIEW_SESSION_TTL_SECONDS);
  return { token, expiresIn: PREVIEW_SESSION_TTL_SECONDS, origin: url.origin };
}

/** Lets the relay serve a machine Space's files on this preview host; null when it does not, or no machine serves the Space. */
export async function machineSpacePreviewToken(userId: string, spaceId: string, host: string, ttlSeconds: number): Promise<string | null> {
  if (!config.relay || config.relay.previewHost !== host) return null;
  const [row] = await db.select({ mid: spaceSandboxes.machineId, binding: spaceSandboxes.machineBinding })
    .from(spaceSandboxes).where(eq(spaceSandboxes.spaceId, spaceId)).limit(1);
  if (!row?.mid || !row.binding) return null;
  return signRelayToken(config.relay.secret, {
    kind: "preview", sub: userId, mid: row.mid, host, target: { space: spaceId, binding: row.binding },
  }, ttlSeconds).token;
}
