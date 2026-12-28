import { CONNECTORS, mailChannelActions } from "@cohub/core/connections";
import * as z from "zod";
import { spaceChannels, userConnections } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import { isChannelConnectorId, SPACE_CHANNEL_ERROR_CODES as CODES, type SpaceChannelErrorCode } from "@cohub/protocol";
import { discordApplicationCommands, discordCommandBody, discordCommandKey, discordCommandLimitError, discordCommandsOf, type ChannelConfig } from "@cohub/protocol/gateway";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { announceChannels } from "./channel-events.js";
import { syncListeners } from "./channel-listeners.js";
import { db } from "./db/index.js";

const logger = createLogger({ serviceName: "cohub-api" });
const SCOPE_MAX_CHATS = 200;
const SCOPE_ID_MAX_LENGTH = 255;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type SpaceChannelRow = typeof spaceChannels.$inferSelect;

export class SpaceChannelError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, readonly code: SpaceChannelErrorCode, message: string, readonly chat?: string) {
    super(message);
    this.name = "SpaceChannelError";
  }

  get body() {
    return { message: this.message, code: this.code, ...(this.chat ? { chat: this.chat } : {}) };
  }
}

/** `null` covers every chat; a list covers only those chats, threads or servers. */
export function parseChannelScope(value: unknown): string[] | null {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length === 0 || !value.every((id) => typeof id === "string" && id.trim() && id.length <= SCOPE_ID_MAX_LENGTH)) {
    throw new SpaceChannelError(400, CODES.inputInvalid, "scope must be null for every chat, or a list of chat ids");
  }
  const scope = [...new Set(value.map((id: string) => id.trim()))];
  if (scope.length > SCOPE_MAX_CHATS) throw new SpaceChannelError(400, CODES.inputInvalid, `scope lists at most ${SCOPE_MAX_CHATS} chats`);
  return scope;
}

/** The connector actions a Space may run on the connection, as its owner. */
export function parseChannelActions(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((action) => typeof action === "string")) throw new SpaceChannelError(400, CODES.inputInvalid, "actions must be a list of the connector's action names");
  return [...new Set(value as string[])];
}

function assertActions(connector: string, actions: string[]) {
  const known = isChannelConnectorId(connector)
    ? Object.entries(CONNECTORS[connector].actions).filter(([name, action]) => !action.ownerOnly && (connector !== "feishu" || mailChannelActions.has(name))).map(([name]) => name)
    : [];
  const unknown = actions.filter((action) => !known.includes(action));
  if (unknown.length > 0) throw new SpaceChannelError(400, CODES.inputInvalid, `${connector} has no action ${unknown.join(", ")}. Actions: ${known.join(", ") || "none"}`);
}

export function channelsChanged(spaceIds: string[], connectionIds: string[]) {
  if (connectionIds.length === 0) return;
  void syncListeners([...new Set(connectionIds)]).catch((error) => logger.error("[SpaceChannels] failed to sync listeners", { connectionIds, error }));
  announceChannels(spaceIds, connectionIds);
}

/** Each chat of a connection belongs to one Space: scopes do not overlap, and one channel may take the rest. */
async function assertScopeFree(tx: Tx, channel: Pick<SpaceChannelRow, "spaceId" | "connectionId" | "scope">) {
  const others = await tx.select({ scope: spaceChannels.scope }).from(spaceChannels)
    .where(and(eq(spaceChannels.connectionId, channel.connectionId), ne(spaceChannels.spaceId, channel.spaceId)));
  if (channel.scope === null) {
    if (others.some((other) => other.scope === null)) {
      throw new SpaceChannelError(409, CODES.everyChatTaken, "Another Space already answers every chat of this connection. Give this channel a scope: the chats it covers.");
    }
    return;
  }
  const taken = channel.scope.find((id) => others.some((other) => other.scope?.includes(id)));
  if (taken) throw new SpaceChannelError(409, CODES.chatTaken, `Another Space's channel already covers ${taken}`, taken);
}

async function assertCommands(tx: Tx, channel: { spaceId: string; connectionId: string; config: ChannelConfig | null }, connector: string) {
  const commands = discordCommandsOf(channel.config);
  if (connector !== "discord_bot") {
    if (commands.length > 0) throw new SpaceChannelError(400, CODES.inputInvalid, "Only Discord channels declare application commands");
    return;
  }
  const others = await tx.select({ config: spaceChannels.config }).from(spaceChannels)
    .where(and(eq(spaceChannels.connectionId, channel.connectionId), ne(spaceChannels.spaceId, channel.spaceId)));
  const channels = others.map((other) => ({ config: other.config as ChannelConfig | null }));
  const declared = new Map(channels.flatMap(({ config }) => discordCommandsOf(config)).map((command) => [discordCommandKey(command), JSON.stringify(discordCommandBody(command))]));
  for (const command of commands) {
    const key = discordCommandKey(command);
    if (declared.has(key) && declared.get(key) !== JSON.stringify(discordCommandBody(command))) {
      throw new SpaceChannelError(409, CODES.inputInvalid, `Another Space's channel on this bot declares ${key} differently. Declare it the same way, or use another name.`);
    }
  }
  const error = discordCommandLimitError(discordApplicationCommands([...channels, channel]));
  if (error) throw new SpaceChannelError(400, CODES.inputInvalid, error);
}

/** Serializes binds of one bot account, across the Cohub accounts that connected it, and against its disconnect. */
async function lockConnection(tx: Tx, userId: string, connectionId: string) {
  const [connection] = await tx.select().from(userConnections)
    .where(and(eq(userConnections.id, connectionId), eq(userConnections.userId, userId)))
    .for("update")
    .limit(1);
  if (!connection) throw new SpaceChannelError(403, CODES.notOwner, "connection not owned by you");
  if (!isChannelConnectorId(connection.connector)) throw new SpaceChannelError(400, CODES.inputInvalid, `${connection.connector} connections cannot be used as channels`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`space-channel:${connection.connector}:${connection.accountId}`}, 0))`);
  return connection;
}

function normalizedScope(connection: typeof userConnections.$inferSelect, scope: string[] | null) {
  if (connection.connector === "feishu") {
    if (!scope?.length || !scope.every((id) => z.email().safeParse(id).success)) {
      throw new SpaceChannelError(400, CODES.inputInvalid, "Choose one or more mailbox addresses");
    }
    return [...new Set(scope.map((id) => id.toLowerCase()))];
  }
  if (connection.connector !== "github" || !scope) return scope;
  const owner = connection.settings.owner?.toLowerCase();
  const ids = [...new Set(scope.map((id) => id.toLowerCase()))];
  if (!ids.every((id) => id === owner || (id.startsWith(`${owner}/`) && /^[\w.-]+\/[\w.-]+$/.test(id)))) {
    throw new SpaceChannelError(400, CODES.inputInvalid, `Use ${owner} or ${owner}/repository as the GitHub scope`);
  }
  return ids;
}

export async function insertSpaceChannel(tx: Tx, input: { userId: string; spaceId: string; connectionId: string; config: ChannelConfig | Record<string, unknown> | null; scope: string[] | null; actions?: string[] }): Promise<SpaceChannelRow> {
  const connection = await lockConnection(tx, input.userId, input.connectionId);
  assertActions(connection.connector, input.actions ?? []);
  if (connection.status !== "active") throw new SpaceChannelError(409, CODES.reconnectRequired, "Connect this account again before using it as a channel");
  const [elsewhere] = await tx.select({ id: spaceChannels.id }).from(spaceChannels)
    .innerJoin(userConnections, eq(userConnections.id, spaceChannels.connectionId))
    .where(and(eq(userConnections.connector, connection.connector), eq(userConnections.accountId, connection.accountId), ne(userConnections.id, connection.id)))
    .limit(1);
  if (elsewhere) throw new SpaceChannelError(409, CODES.botTaken, "Another Cohub account already uses this bot as a channel");
  const [existing] = await tx.select({ id: spaceChannels.id }).from(spaceChannels)
    .where(and(eq(spaceChannels.spaceId, input.spaceId), eq(spaceChannels.connectionId, input.connectionId))).limit(1);
  if (existing) throw new SpaceChannelError(409, CODES.alreadyBound, "This connection is already a channel of the Space");
  const scope = normalizedScope(connection, input.scope);
  await assertScopeFree(tx, { ...input, scope });
  const config = connection.connector === "github" || connection.connector === "feishu" ? { inbound: { chat: false } } : input.config as ChannelConfig | null;
  await assertCommands(tx, { ...input, config }, connection.connector);
  const [channel] = await tx.insert(spaceChannels)
    .values({ spaceId: input.spaceId, connectionId: input.connectionId, config, scope, actions: input.actions ?? [] })
    .returning();
  return channel as SpaceChannelRow;
}

export async function bindSpaceChannel(input: Parameters<typeof insertSpaceChannel>[1]): Promise<SpaceChannelRow> {
  const channel = await db.transaction((tx) => insertSpaceChannel(tx, input));
  channelsChanged([channel.spaceId], [channel.connectionId]);
  return channel;
}

/** Config is the Space's to change; the scope and the allowed actions say what a bot does, so only its owner changes them. */
export async function updateSpaceChannel(input: { userId: string; spaceId: string; connectionId: string; patch: { config?: ChannelConfig | null; scope?: string[] | null; actions?: string[] } }): Promise<SpaceChannelRow> {
  const channel = await db.transaction(async (tx) => {
    if (input.patch.scope !== undefined || input.patch.actions !== undefined) {
      const connection = await lockConnection(tx, input.userId, input.connectionId);
      assertActions(connection.connector, input.patch.actions ?? []);
      if (input.patch.scope !== undefined) input.patch.scope = normalizedScope(connection, input.patch.scope);
    }
    const [current] = await tx.select().from(spaceChannels)
      .where(and(eq(spaceChannels.spaceId, input.spaceId), eq(spaceChannels.connectionId, input.connectionId))).limit(1);
    if (!current) throw new SpaceChannelError(404, CODES.notBound, "channel not bound to this space");
    if (input.patch.scope !== undefined) await assertScopeFree(tx, { ...current, scope: input.patch.scope });
    if (input.patch.config !== undefined) {
      const [connection] = await tx.select({ connector: userConnections.connector }).from(userConnections)
        .where(eq(userConnections.id, current.connectionId)).for("update").limit(1);
      await assertCommands(tx, { ...current, config: input.patch.config }, connection?.connector ?? "");
    }
    const [updated] = await tx.update(spaceChannels)
      .set({
        ...(input.patch.config !== undefined ? { config: input.patch.config } : {}),
        ...(input.patch.scope !== undefined ? { scope: input.patch.scope } : {}),
        ...(input.patch.actions !== undefined ? { actions: input.patch.actions } : {}),
      })
      .where(eq(spaceChannels.id, current.id))
      .returning();
    return updated as SpaceChannelRow;
  });
  channelsChanged([channel.spaceId], [channel.connectionId]);
  return channel;
}

/** Removes Space channels, all of a Space's or only those on one user's connections; the caller syncs the listeners. */
export async function deleteSpaceChannels(tx: Tx | typeof db, where: { spaceId: string; connectionId?: string; userId?: string }): Promise<string[]> {
  const rows = await tx.select({ id: spaceChannels.id, connectionId: spaceChannels.connectionId }).from(spaceChannels)
    .innerJoin(userConnections, eq(userConnections.id, spaceChannels.connectionId))
    .where(and(
      eq(spaceChannels.spaceId, where.spaceId),
      where.connectionId ? eq(spaceChannels.connectionId, where.connectionId) : undefined,
      where.userId ? eq(userConnections.userId, where.userId) : undefined,
    ));
  if (rows.length > 0) await tx.delete(spaceChannels).where(inArray(spaceChannels.id, rows.map((row) => row.id)));
  return rows.map((row) => row.connectionId);
}

export async function revokeSpaceChannel(userId: string, spaceId: string, connectionId: string): Promise<boolean> {
  const removed = await deleteSpaceChannels(db, { spaceId, connectionId, userId });
  channelsChanged([spaceId], removed);
  return removed.length > 0;
}
