import { createLogger } from "@cohub/infra/logging";
import type { Context } from "hono";
import { hasPermission } from "../../permissions.js";
import { getSpaceSandboxBySpaceId } from "../../space-sandboxes.js";
import { getSpaceById } from "../../space-sessions.js";
import { ensureInternalRequest, getOptionalAuth, isMachineRuntime, requireValidId } from "../middleware.js";

const logger = createLogger({ serviceName: "cohub-api" });

/** Whether a computer may register a local Space's Harnesses, or its files, with the Gateway. */
export async function authorizeLocalSandbox(c: Context) {
  const forbidden = ensureInternalRequest(c);
  if (forbidden) return forbidden;

  const user = getOptionalAuth(c);
  if (!user) return c.json({ ok: false, message: "authentication is required" }, 401);

  const body = await c.req.json<{ spaceId?: string; purpose?: string }>().catch(() => null);
  const spaceId = typeof body?.spaceId === "string" ? body.spaceId.trim() : "";
  if (!spaceId || !requireValidId(spaceId)) return c.json({ ok: false, message: "spaceId is required" }, 400);

  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ ok: false, message: "space not found" }, 404);

  const allowed = await hasPermission(user, "sandbox.manage", { spaceId }).catch((error) => {
    logger.warn("[LocalSandbox] failed to authorize connect", { spaceId, userId: user.uuid, error });
    return false;
  });
  if (!allowed) return c.json({ ok: false, message: "missing sandbox.manage permission" }, 403);

  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  if (sandbox?.provider !== "local") {
    return c.json({ ok: false, message: "space is not configured for a local sandbox" }, 409);
  }
  // Its files go through the relay, so a machine's token only registers the Harnesses.
  const harnessOfMachine = isMachineRuntime(c) && body?.purpose === "harness";
  if (sandbox.machineId && !harnessOfMachine) {
    return c.json({ ok: false, message: "space is served by a machine; stop that with cohub machine unserve first" }, 409);
  }

  return c.json({ ok: true, spaceId, userId: user.uuid });
}
