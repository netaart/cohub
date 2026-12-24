import { spaceSandboxes } from "@cohub/db";
import { signRelayToken } from "@cohub/sandbox-client";
import { eq } from "drizzle-orm";
import { config } from "./config.js";
import { db } from "./db/index.js";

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
