import { spaceChannels, userConnections } from "@cohub/db";
import { CONNECTOR_CHANNELS, isChannelConnectorId, type SpaceChannel } from "@cohub/protocol";
import type { ChannelConfig } from "@cohub/protocol/gateway";
import { eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { fallbackBoundChannelHealth, getChannelHealthMap } from "../../channel-health.js";
import { db } from "../../db/index.js";
import { mergeChannelConfig, parseChannelConfigPatch, validateChannelModelConfig } from "../../lib/channel-model-config.js";
import { authzDenied, getOptionalAuth, requireValidId, useAuth } from "../../lib/middleware.js";
import { hasPermission } from "../../permissions.js";
import {
  bindSpaceChannel,
  deleteSpaceChannels,
  parseChannelScope,
  SpaceChannelError,
  syncChannelListeners,
  updateSpaceChannel,
} from "../../space-channels.js";

const router = new Hono();

async function listSpaceChannels(spaceId: string, connectionId?: string): Promise<SpaceChannel[]> {
  const rows = await db
    .select({ channel: spaceChannels, connection: userConnections })
    .from(spaceChannels)
    .innerJoin(userConnections, eq(userConnections.id, spaceChannels.connectionId))
    .where(eq(spaceChannels.spaceId, spaceId))
    .orderBy(spaceChannels.createdAt);
  const shown = connectionId ? rows.filter((row) => row.connection.id === connectionId) : rows;
  const health = await getChannelHealthMap(shown.map((row) => row.connection.id));
  return shown.flatMap(({ channel, connection }) => isChannelConnectorId(connection.connector) ? [{
    id: channel.id,
    spaceId: channel.spaceId,
    connectionId: connection.id,
    scope: channel.scope,
    config: (channel.config as ChannelConfig | null) ?? null,
    createdAt: channel.createdAt?.toISOString() ?? null,
    connection: {
      id: connection.id,
      userId: connection.userId,
      connector: connection.connector,
      provider: CONNECTOR_CHANNELS[connection.connector],
      label: connection.label,
      avatarUrl: connection.avatarUrl,
      status: connection.status,
    },
    health: health.get(connection.id) ?? fallbackBoundChannelHealth(),
  }] : []);
}

async function respond(c: Context, spaceId: string, connectionId: string, run: () => Promise<unknown>, status: 200 | 201 = 200) {
  try {
    await run();
  } catch (error) {
    if (error instanceof SpaceChannelError) return c.json({ message: error.message }, error.status);
    throw error;
  }
  const [channel] = await listSpaceChannels(spaceId, connectionId);
  return channel ? c.json(channel, status) : c.json({ message: "channel not bound to this space" }, 404);
}

function parsePatch(body: { config?: unknown; scope?: unknown } | null) {
  return {
    ...(body && "config" in body ? { config: parseChannelConfigPatch(body.config ?? null) } : {}),
    ...(body && "scope" in body ? { scope: parseChannelScope(body.scope) } : {}),
  };
}

async function manage(c: Context) {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id") ?? "";
  const connectionId = c.req.param("connectionId") ?? "";
  if (!requireValidId(spaceId) || !requireValidId(connectionId)) return c.json({ message: "space or channel not found" }, 404);
  if (!(await hasPermission(user, "channel.manage", { spaceId }))) return authzDenied(c);
  return { user, spaceId, connectionId };
}

router.get("/:id/channels", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasPermission(user, "channel.view", { spaceId }))) return authzDenied(c);
  return c.json(await listSpaceChannels(spaceId));
});

router.post("/:id/channels/:connectionId", async (c) => {
  const target = await manage(c);
  if (target instanceof Response) return target;
  const { user, spaceId, connectionId } = target;
  let patch: ReturnType<typeof parsePatch>;
  try {
    patch = parsePatch(await c.req.json().catch(() => null));
  } catch (error) {
    return c.json({ message: error instanceof Error ? error.message : "invalid channel" }, 400);
  }
  if (!(await validateChannelModelConfig(db, spaceId, patch.config?.model ?? null))) return c.json({ message: "model not found" }, 400);
  return respond(c, spaceId, connectionId, () => bindSpaceChannel({ userId: user.uuid, spaceId, connectionId, config: patch.config ?? null, scope: patch.scope ?? null }), 201);
});

router.patch("/:id/channels/:connectionId", async (c) => {
  const target = await manage(c);
  if (target instanceof Response) return target;
  const { user, spaceId, connectionId } = target;
  let patch: ReturnType<typeof parsePatch>;
  try {
    patch = parsePatch(await c.req.json().catch(() => null));
  } catch (error) {
    return c.json({ message: error instanceof Error ? error.message : "invalid channel" }, 400);
  }
  if (patch.config !== undefined) {
    const [current] = await listSpaceChannels(spaceId, connectionId);
    if (!current) return c.json({ message: "channel not bound to this space" }, 404);
    patch.config = mergeChannelConfig(current.config, patch.config);
    if (!(await validateChannelModelConfig(db, spaceId, patch.config?.model ?? null))) return c.json({ message: "model not found" }, 400);
  }
  return respond(c, spaceId, connectionId, () => updateSpaceChannel({ userId: user.uuid, spaceId, connectionId, patch }));
});

router.delete("/:id/channels/:connectionId", async (c) => {
  const target = await manage(c);
  if (target instanceof Response) return target;
  const removed = await deleteSpaceChannels(db, { spaceId: target.spaceId, connectionId: target.connectionId });
  if (removed.length === 0) return c.json({ message: "channel not bound to this space" }, 404);
  syncChannelListeners(removed);
  return c.json({ ok: true });
});

export default router;
