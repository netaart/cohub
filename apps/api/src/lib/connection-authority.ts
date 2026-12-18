import { isChannelReplyAction, isChannelTurnSource, isOutsideSource } from "@cohub/protocol";
import { sessionTurns } from "@cohub/db";
import { and, eq, sql } from "drizzle-orm";
import type { db as database } from "../db/index.js";
import type { ExecutionAuthPrincipal } from "../auth.js";

/** An agent or command acting for its user alone: not an App, not for a viewer, not narrowed to scopes. */
const actsForItsUser = (execution: ExecutionAuthPrincipal) =>
  Boolean(execution.actorUserId) && !execution.appId && !execution.viewerUserId && execution.scopes.length === 0;

/** Every connection of its user, unless it works on text someone outside Cohub wrote: a channel Chat or a connection hook. */
export const mayUseConnections = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !isOutsideSource(execution.source);

/** Its user's machines, on the terms of their connections: running commands there is no less trust. */
export const mayUseMachines = mayUseConnections;

export const inheritedSource = (execution: Pick<ExecutionAuthPrincipal, "source"> | null) =>
  execution && isOutsideSource(execution.source) ? execution.source : null;

/** The actions a Space's channel allows. Connection hooks act through these; channel Chats answer through the channel itself. */
export const mayRunChannelActions = (execution: ExecutionAuthPrincipal) =>
  actsForItsUser(execution) && !isChannelTurnSource(execution.source);

export function isDiscordReply(execution: ExecutionAuthPrincipal, spaceId: string, action: string) {
  return execution.spaceId === spaceId && execution.source === "discord" && actsForItsUser(execution)
    && execution.attribution?.kind === "channel" && !!execution.turnId && !!execution.sessionId && isChannelReplyAction(action);
}

export async function permitsDiscordReply(db: Pick<typeof database, "select">, reply: ExecutionAuthPrincipal, connectionId: string, action: string, input: unknown) {
  if (!reply.turnId || !reply.sessionId || !reply.actorUserId || reply.attribution?.kind !== "channel") return false;
  const origin = sql`${sessionTurns.meta}->'context'->'channel'`;
  const [turn] = await db.select({ chat: sql<string>`${origin}->>'chatId'`, message: sql<string>`${origin}->>'messageId'` })
    .from(sessionTurns).where(and(
      eq(sessionTurns.id, reply.turnId), eq(sessionTurns.sessionId, reply.sessionId), eq(sessionTurns.spaceId, reply.spaceId),
      eq(sessionTurns.userUuid, reply.actorUserId), eq(sessionTurns.status, "running"),
      sql`${sessionTurns.meta}->>'accessMode' = 'full_access'`, sql`${sessionTurns.meta}->'context'->>'kind' = 'channel'`,
      sql`${sessionTurns.meta}->'context'->>'spaceChannelId' = ${reply.attribution.id}`, sql`${origin}->>'connectionId' = ${connectionId}`,
      sql`${sessionTurns.meta}->'replyActions' ? ${action}`,
    )).limit(1);
  return !!turn && matchesDiscordReply(action, input, turn.chat, turn.message);
}

export function matchesDiscordReply(action: string, input: unknown, chatId: string, messageId: string) {
  if (!chatId || !messageId || !input || typeof input !== "object" || !("channelId" in input) || input.channelId !== chatId) return false;
  if (action === "add_reaction") return "messageId" in input && input.messageId === messageId;
  return (action === "send_message" || action === "send_file") && (!("replyTo" in input) || input.replyTo === messageId);
}
