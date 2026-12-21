import { randomUUID } from "node:crypto";
import { spaceSandboxes } from "@cohub/db";
import type { SpacePreviewSessionCredential } from "@cohub/protocol";
import type { PreviewTarget } from "@cohub/protocol/relay";
import { signRelayToken, type RelayConfig } from "@cohub/sandbox-client";
import { eq } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { createPreviewSessionToken, PREVIEW_SESSION_TTL_SECONDS } from "./preview-sessions.js";

/** Each preview gets its own origin. Untrusted HTML never runs on the relay or another preview's origin. */
export function relayPreview(relay: RelayConfig, userId: string, machineId: string, target: PreviewTarget, expiresIn = PREVIEW_SESSION_TTL_SECONDS) {
  const url = new URL(relay.url);
  const domain = url.hostname === "127.0.0.1" || url.hostname === "[::1]" ? "localhost" : url.hostname;
  url.hostname = `p-${randomUUID()}.${domain}`;
  if (!url.hostname.startsWith("p-")) throw new Error("RELAY_URL needs a DNS hostname with wildcard preview routing");
  const { token } = signRelayToken(relay.secret, {
    kind: "preview", sub: userId, mid: machineId, host: url.host, target,
  }, expiresIn);
  return { token, expiresIn, origin: url.origin };
}

export async function machineSpacePreview(userUuid: string, spaceId: string, expiresIn?: number) {
  if (!config.relay) return null;
  const [row] = await db.select({ mid: spaceSandboxes.machineId, binding: spaceSandboxes.machineBinding })
    .from(spaceSandboxes).where(eq(spaceSandboxes.spaceId, spaceId)).limit(1);
  if (!row?.mid || !row.binding) return null;
  return relayPreview(config.relay, userUuid, row.mid, { space: spaceId, binding: row.binding }, expiresIn);
}

export async function spacePreviewCredential(userUuid: string, spaceId: string): Promise<SpacePreviewSessionCredential> {
  return await machineSpacePreview(userUuid, spaceId) ?? {
    token: createPreviewSessionToken({ userUuid, spaceId }), expiresIn: PREVIEW_SESSION_TTL_SECONDS,
  };
}
