import { spaceChannels, userConnections } from "@cohub/db";
import { CONNECTION_ERROR_CODES as CODES, CONNECTOR_CHANNELS, isChannelConnectorId, SPACE_CHANNEL_ERROR_CODES, type SpaceChannel } from "@cohub/protocol";
import type { ChannelConfig } from "@cohub/protocol/gateway";
import { and, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { fallbackBoundChannelHealth, getChannelHealthMap } from "../../channel-health.js";
import { connections } from "../../connections.js";
import { db } from "../../db/index.js";
import { mergeChannelConfig, parseChannelConfigPatch, validateChannelModelConfig } from "../../lib/channel-model-config.js";
import { connectionActionBodyLimit, connectionActionResponse, readConnectionActionRequest } from "../../lib/connection-actions.js";
import { isDiscordReply, mayRunChannelActions, mayUseConnections, permitsDiscordReply } from "../../lib/connection-authority.js";
import { authzDenied, getExecutionPrincipal, getOptionalAuth, requireValidId, useAuth, type RequestPrincipal } from "../../lib/middleware.js";
import { getRoleForSpaceUser, hasPermission } from "../../permissions.js";
import {
  bindSpaceChannel,
  channelsChanged,
  deleteSpaceChannels,
  parseChannelActions,
  parseChannelScope,
  SpaceChannelError,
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
    actions: channel.actions,
    createdAt: channel.createdAt?.toISOString() ?? null,
    connection: {
      id: connection.id,
      userId: connection.userId,
      connector: connection.connector,
      provider: CONNECTOR_CHANNELS[connection.connector],
      label: connection.label,
      name: connection.name,
      avatarUrl: connection.avatarUrl,
      status: connection.status,
    },
    health: health.get(connection.id) ?? fallbackBoundChannelHealth(),
  }] : []);
}

const notBound = (c: Context) => c.json({ message: "channel not bound to this space", code: SPACE_CHANNEL_ERROR_CODES.notBound }, 404);
const invalid = (c: Context, error: unknown) =>
  c.json({ message: error instanceof Error ? error.message : "invalid channel", code: SPACE_CHANNEL_ERROR_CODES.inputInvalid }, 400);

async function respond(c: Context, spaceId: string, connectionId: string, run: () => Promise<unknown>, status: 200 | 201 = 200) {
  try {
    await run();
  } catch (error) {
    if (error instanceof SpaceChannelError) return c.json(error.body, error.status);
    throw error;
  }
  const [channel] = await listSpaceChannels(spaceId, connectionId);
  return channel ? c.json(channel, status) : notBound(c);
}

function parsePatch(body: { config?: unknown; scope?: unknown; actions?: unknown } | null) {
  return {
    ...(body && "config" in body ? { config: parseChannelConfigPatch(body.config ?? null) } : {}),
    ...(body && "scope" in body ? { scope: parseChannelScope(body.scope) } : {}),
    ...(body && "actions" in body ? { actions: parseChannelActions(body.actions) } : {}),
  };
}

const principalOf = (c: Context) => c.get("principal") as RequestPrincipal | null | undefined;

async function manage(c: Context) {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id") ?? "";
  const connectionId = c.req.param("connectionId") ?? "";
  if (!requireValidId(spaceId) || !requireValidId(connectionId)) return c.json({ message: "space or channel not found" }, 404);
  const execution = getExecutionPrincipal(c);
  if (execution && !mayUseConnections(execution)) return c.json({ message: "This credential cannot manage channels", code: CODES.accessDenied }, 403);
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
    return invalid(c, error);
  }
  if (!(await validateChannelModelConfig(db, spaceId, patch.config?.model ?? null))) return c.json({ message: "model not found" }, 400);
  return respond(c, spaceId, connectionId, () => bindSpaceChannel({ userId: user.uuid, spaceId, connectionId, config: patch.config ?? null, scope: patch.scope ?? null, actions: patch.actions }), 201);
});

router.patch("/:id/channels/:connectionId", async (c) => {
  const target = await manage(c);
  if (target instanceof Response) return target;
  const { user, spaceId, connectionId } = target;
  let patch: ReturnType<typeof parsePatch>;
  try {
    patch = parsePatch(await c.req.json().catch(() => null));
  } catch (error) {
    return invalid(c, error);
  }
  if (patch.config !== undefined) {
    const [current] = await listSpaceChannels(spaceId, connectionId);
    if (!current) return notBound(c);
    if (current.connection.connector === "feishu") return invalid(c, new Error("Mailbox channels only receive events"));
    if (current.connection.connector === "github") return invalid(c, new Error("GitHub channels only receive events"));
    patch.config = mergeChannelConfig(current.config, patch.config);
    if (!(await validateChannelModelConfig(db, spaceId, patch.config?.model ?? null))) return c.json({ message: "model not found" }, 400);
  }
  return respond(c, spaceId, connectionId, () => updateSpaceChannel({ userId: user.uuid, spaceId, connectionId, patch }));
});

router.delete("/:id/channels/:connectionId", async (c) => {
  const target = await manage(c);
  if (target instanceof Response) return target;
  const removed = await deleteSpaceChannels(db, { spaceId: target.spaceId, connectionId: target.connectionId });
  if (removed.length === 0) return notBound(c);
  channelsChanged([target.spaceId], removed);
  return c.json({ ok: true });
});

/**
 * Runs a connector action the channel allows, as the connection's owner. This is how the Space's hooks, scheduled
 * prompts and agents act on a bot that is not theirs: the owner's allowlist is the whole of what they can do with it.
 */
router.post("/:id/channels/:connectionId/actions/:action", connectionActionBodyLimit, async (c) => {
  const spaceId = c.req.param("id");
  const connectionId = c.req.param("connectionId");
  const action = c.req.param("action");
  if (!requireValidId(spaceId) || !requireValidId(connectionId)) return c.json({ message: "space or channel not found" }, 404);
  const principal = principalOf(c);
  if (!principal) return c.json({ message: "unauthorized" }, 401);
  const reply = principal.type === "execution" && isDiscordReply(principal.execution, spaceId, action) ? principal.execution : null;
  const allowed = principal.type === "user" || reply
    || (principal.type === "execution" && principal.execution.spaceId === spaceId && mayRunChannelActions(principal.execution));
  if (!allowed) return c.json({ message: "This credential cannot run a channel's actions", code: CODES.accessDenied }, 403);
  const user = useAuth(c);
  if (user instanceof Response) return user;
  // Members only: an access policy can grant command.execute to anyone signed in.
  if (!(await getRoleForSpaceUser(spaceId, user.uuid)) || !(await hasPermission(user, "command.execute", { spaceId }))) return authzDenied(c);

  const [channel] = await db
    .select({ id: spaceChannels.id, actions: spaceChannels.actions, ownerId: userConnections.userId, connector: userConnections.connector })
    .from(spaceChannels)
    .innerJoin(userConnections, eq(userConnections.id, spaceChannels.connectionId))
    .where(and(eq(spaceChannels.spaceId, spaceId), eq(spaceChannels.connectionId, connectionId)))
    .limit(1);
  if (!channel) return notBound(c);
  if (reply && (channel.connector !== "discord_bot" || reply.attribution?.id !== channel.id || reply.actorUserId !== channel.ownerId)) return authzDenied(c);
  if (!channel.actions.includes(action)) {
    return c.json({
      message: `This channel does not allow ${action}. Allowed: ${channel.actions.join(", ") || "none"}. The connection's owner allows actions in the Space's channel settings.`,
      code: CODES.accessDenied,
    }, 403);
  }
  const request = await readConnectionActionRequest(c);
  if (request instanceof Response) return request;
  if (reply && !(await permitsDiscordReply(db, reply, connectionId, action, request.input))) return authzDenied(c);
  return connectionActionResponse(c, () => connections.run({ channelSpace: spaceId, userId: channel.ownerId, id: connectionId, action, ...request }));
});

export default router;
