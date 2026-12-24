import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { accessPolicies, spaceSessions } from "@cohub/db";
import { requireValidId, useAuth, authzDenied } from "../lib/middleware.js";
import { hasPermission } from "../permissions.js";
import type { AccessPolicyRole } from "@cohub/db";
import { syncSessionBoardsLater } from "../board-session-sync.js";

const router = new Hono();
const VALID_ROLES = new Set<AccessPolicyRole>(["guest", null]);

// Session-level access (share/unshare) is gated on `session.access.manage`, held
// by builders and hosts. Space-level access and member management stay host-only.

router.get("/:id/access", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const [session] = await db.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, sessionId)).limit(1);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "member.view", { spaceId: session.spaceId, sessionId }))) return authzDenied(c);

  const [policy] = await db
    .select({ signed_in_user: accessPolicies.signedInUserRole, anonymous_user: accessPolicies.anonymousUserRole })
    .from(accessPolicies)
    .where(and(eq(accessPolicies.resourceType, "session"), eq(accessPolicies.resourceId, sessionId)))
    .limit(1);

  return c.json({
    signed_in_user: policy?.signed_in_user ?? null,
    anonymous_user: policy?.anonymous_user ?? null,
  });
});

router.patch("/:id/access", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const [session] = await db.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, sessionId)).limit(1);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.access.manage", { spaceId: session.spaceId, sessionId }))) return authzDenied(c);

  const body = await c.req.json<{ signed_in_user?: AccessPolicyRole; anonymous_user?: AccessPolicyRole }>().catch(() => null);
  if (!body || (body.signed_in_user === undefined && body.anonymous_user === undefined)) {
    return c.json({ message: "invalid body" }, 400);
  }
  if (
    (body.signed_in_user !== undefined && !VALID_ROLES.has(body.signed_in_user)) ||
    (body.anonymous_user !== undefined && !VALID_ROLES.has(body.anonymous_user))
  ) {
    return c.json({ message: "session access role must be guest or null" }, 400);
  }

  const updateSet: { signedInUserRole?: AccessPolicyRole; anonymousUserRole?: AccessPolicyRole; updatedBy: string; updatedAt: Date } = {
    updatedBy: user.uuid,
    updatedAt: new Date(),
  };
  if (body.signed_in_user !== undefined) updateSet.signedInUserRole = body.signed_in_user;
  if (body.anonymous_user !== undefined) updateSet.anonymousUserRole = body.anonymous_user;

  const [policy] = await db
    .insert(accessPolicies)
    .values({
      resourceType: "session",
      resourceId: sessionId,
      signedInUserRole: body.signed_in_user ?? null,
      anonymousUserRole: body.anonymous_user ?? null,
      createdBy: user.uuid,
      updatedBy: user.uuid,
    })
    .onConflictDoUpdate({
      target: [accessPolicies.resourceType, accessPolicies.resourceId],
      set: updateSet,
    })
    .returning();
  void syncSessionBoardsLater(sessionId);

  return c.json({
    signed_in_user: policy?.signedInUserRole ?? null,
    anonymous_user: policy?.anonymousUserRole ?? null,
  });
});

router.delete("/:id/access", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const sessionId = c.req.param("id");
  if (!sessionId || !requireValidId(sessionId)) return c.json({ message: "session not found" }, 404);

  const [session] = await db.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, sessionId)).limit(1);
  if (!session) return c.json({ message: "session not found" }, 404);
  if (!(await hasPermission(user, "session.access.manage", { spaceId: session.spaceId, sessionId }))) return authzDenied(c);

  await db.delete(accessPolicies).where(and(eq(accessPolicies.resourceType, "session"), eq(accessPolicies.resourceId, sessionId)));
  void syncSessionBoardsLater(sessionId);
  return c.json({ ok: true });
});

export default router;
