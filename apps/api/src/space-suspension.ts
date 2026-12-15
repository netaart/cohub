import { AsyncLocalStorage } from "node:async_hooks";
import { spaces } from "@cohub/db";
import { isUuidOrShortUuid } from "@cohub/protocol/identifiers";
import { isSpaceSuspended as checkSuspension } from "@cohub/core/permissions";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { db } from "./db/index.js";
import type { RequestPrincipal } from "./lib/middleware.js";

const checks = new AsyncLocalStorage<Map<string, Promise<boolean>>>();

export function isSpaceSuspended(spaceId: string): Promise<boolean> {
  const cache = checks.getStore();
  const cached = cache?.get(spaceId);
  if (cached) return cached;
  const check = checkSuspension(db, spaceId);
  cache?.set(spaceId, check);
  return check;
}

export { notSuspended } from "@cohub/core/permissions";

export async function withoutSuspendedSpaces(ids: readonly string[]) {
  if (!ids.length) return [];
  const rows = await db.select({ id: spaces.id }).from(spaces).where(and(inArray(spaces.id, ids), isNull(spaces.suspendedAt)));
  const allowed = new Set(rows.map((row) => row.id));
  return ids.filter((id) => allowed.has(id));
}

export function spaceSuspended(c: Context, spaceId?: string) {
  c.header("Cache-Control", "private, no-store");
  return c.json({ code: "space_suspended", message: "This Space has been suspended.", spaceId }, 403);
}

const withSpaceChecks: MiddlewareHandler = (c, next) => checks.run(new Map(), async () => {
  const principal = c.get("principal") as RequestPrincipal | null;
  const source = principal?.type === "execution" ? principal.execution
    : principal?.type === "app_session" ? principal.appSession
    : principal?.type === "preview_session" ? principal.previewSession : null;
  if (source?.spaceId && await isSpaceSuspended(source.spaceId)) return spaceSuspended(c);
  await next();
});

const guardSpace: MiddlewareHandler = async (c, next) => {
  const id = c.req.param("spaceId");
  if (id && isUuidOrShortUuid(id) && await isSpaceSuspended(id)) return spaceSuspended(c, id);
  await next();
};

export function installSpaceChecks(router: Hono) {
  router.use("*", withSpaceChecks);
  router.get("/api/spaces/:spaceId/availability", async (c) => {
    const id = c.req.param("spaceId");
    c.header("Cache-Control", "private, no-store");
    if (!isUuidOrShortUuid(id)) return c.json({ message: "space not found" }, 404);
    const [row] = await db.select({ suspendedAt: spaces.suspendedAt }).from(spaces).where(eq(spaces.id, id)).limit(1);
    if (!row) return c.json({ message: "space not found" }, 404);
    if (row.suspendedAt) return spaceSuspended(c, id);
    return c.json({ available: true });
  });
  router.use("/api/spaces/:spaceId/*", guardSpace);
  router.use("/api/spaces/:spaceId", guardSpace);
  router.use("/s/:spaceId/*", guardSpace);
  router.use("/internal/spaces/:spaceId/sandbox", guardSpace);
  router.use("/internal/spaces/:spaceId/sandbox/recover", guardSpace);
  router.use("/internal/spaces/:spaceId/sessions/:sessionId/prompt", guardSpace);
}
