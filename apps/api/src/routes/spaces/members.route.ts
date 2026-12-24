import { and, count, eq } from "drizzle-orm";
import { Hono } from "hono";
import { channelsChanged, deleteSpaceChannels } from "../../space-channels.js";
import { db } from "../../db/index.js";
import { spaceMembers, userProfiles } from "@cohub/db";
import type { SpaceRole } from "@cohub/db";
import { requireValidId, useAuth, authzDenied } from "../../lib/middleware.js";
import { isRoleLowerThan } from "@cohub/core/permissions";
import { hasPermission, getRoleForSpaceUser } from "../../permissions.js";
import { getSpaceById } from "../../space-sessions.js";
import { fallbackPublicUserProfile } from "../../user-profiles.js";
import { dispatchSpaceListChanged } from "../../space-list-events.js";


const VALID_ROLES: SpaceRole[] = ["host", "builder", "guest"];
const router = new Hono();

async function isLastHost(spaceId: string): Promise<boolean> {
  const rows = await db
    .select({ count: count() })
    .from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.role, "host")));
  return (rows[0]?.count ?? 0) <= 1;
}

router.get("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "member.view", { spaceId }))) return authzDenied(c);

  const items = await db
    .select({
      userId: spaceMembers.userId,
      role: spaceMembers.role,
      createdAt: spaceMembers.createdAt,
      updatedAt: spaceMembers.updatedAt,
      profile: {
        userUuid: userProfiles.userUuid,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
      },
    })
    .from(spaceMembers)
    .leftJoin(userProfiles, eq(userProfiles.userUuid, spaceMembers.userId))
    .where(eq(spaceMembers.spaceId, spaceId))
    .orderBy(spaceMembers.createdAt);

  return c.json({
    items: items.map((item) => ({
      ...item,
      profile: item.profile?.userUuid
        ? item.profile
        : fallbackPublicUserProfile(item.userId),
    })),
  });
});

router.put("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "member.manage", { spaceId }))) return authzDenied(c);
  const actorRole = await getRoleForSpaceUser(spaceId, user.uuid);
  if (actorRole !== "host") return authzDenied(c);

  const space = await getSpaceById(spaceId);
  if (!space) return c.json({ message: "space not found" }, 404);

  const body = await c.req.json<{ userId?: string; role?: SpaceRole }>().catch(() => null);
  if (!body?.userId || !body.role) return c.json({ message: "userId and role are required" }, 400);
  if (!requireValidId(body.userId)) return c.json({ message: "userId must be a valid UUID" }, 400);
  if (!VALID_ROLES.includes(body.role)) return c.json({ message: "invalid role" }, 400);
  const targetUserId = body.userId;
  const newRole = body.role;

  const currentRole = await getRoleForSpaceUser(spaceId, targetUserId);
  if (currentRole === "host" && newRole !== "host") {
    if (await isLastHost(spaceId))
      return c.json({ message: "cannot demote the last host" }, 400);
  }

  const shouldUnbindChannels = Boolean(currentRole && isRoleLowerThan(newRole, currentRole));
  const { member, unboundConnectionIds } = await db.transaction(async (tx) => {
    const [updatedMember] = await tx
      .insert(spaceMembers)
      .values({
        spaceId,
        userId: targetUserId,
        role: newRole,
        createdBy: user.uuid,
        updatedBy: user.uuid,
      })
      .onConflictDoUpdate({
        target: [spaceMembers.spaceId, spaceMembers.userId],
        set: { role: newRole, updatedBy: user.uuid, updatedAt: new Date() },
      })
      .returning();

    if (!shouldUnbindChannels) {
      return { member: updatedMember, unboundConnectionIds: [] as string[] };
    }

    return { member: updatedMember, unboundConnectionIds: await deleteSpaceChannels(tx, { spaceId, userId: targetUserId }) };
  });

  channelsChanged([spaceId], unboundConnectionIds);
  await dispatchSpaceListChanged(spaceId, [targetUserId]);

  return c.json(member);
});

router.delete("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "member.manage", { spaceId }))) return authzDenied(c);
  const actorRole = await getRoleForSpaceUser(spaceId, user.uuid);
  if (actorRole !== "host") return authzDenied(c);

  const body = await c.req.json<{ userId?: string }>().catch(() => null);
  if (!body?.userId || !requireValidId(body.userId)) return c.json({ message: "userId is required" }, 400);
  const targetUserId = body.userId;

  const targetRole = await getRoleForSpaceUser(spaceId, targetUserId);
  if (!targetRole) return c.json({ ok: true });

  if (targetRole === "host" && await isLastHost(spaceId))
    return c.json({ message: "cannot remove the last host" }, 400);

  const unboundConnectionIds = await db.transaction(async (tx) => {
    const connectionIds = await deleteSpaceChannels(tx, { spaceId, userId: targetUserId });
    await tx
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, targetUserId)));
    return connectionIds;
  });
  channelsChanged([spaceId], unboundConnectionIds);
  await dispatchSpaceListChanged(spaceId, [targetUserId]);

  return c.json({ ok: true });
});

export default router;
