import { spaceMembers, spaces, userConnections } from "@cohub/db";
import { and, eq, inArray } from "drizzle-orm";
import type { db as database } from "../db/index.js";
import type { ChannelChatKind, ChannelSenderRole } from "@cohub/protocol";
import type { GatewayChannelCommand } from "@cohub/protocol/gateway";

export async function linkedDiscordMember(db: Pick<typeof database, "select">, spaceId: string, discordId: string) {
  const members = db.select({ id: spaces.userUuid }).from(spaces).where(eq(spaces.id, spaceId))
    .union(db.select({ id: spaceMembers.userId }).from(spaceMembers).where(eq(spaceMembers.spaceId, spaceId)));
  const matches = await db.select({ id: userConnections.userId }).from(userConnections).where(and(
    inArray(userConnections.userId, members), eq(userConnections.connector, "discord"),
    eq(userConnections.accountId, discordId), eq(userConnections.status, "active"),
  )).limit(2);
  return matches.length === 1 ? matches[0]?.id ?? null : null;
}

export function discordCommandRequirement(command: GatewayChannelCommand, kind?: ChannelChatKind, role?: ChannelSenderRole) {
  if (command.name === "new" && kind !== "direct" && role !== "admin" && role !== "owner") {
    return "Only a Discord channel administrator or a linked Space channel manager can reset this conversation.";
  }
  if ((command.name === "model" || command.name === "models") && command.args?.trim()) {
    return "Changing models requires a Space channel manager with a linked Discord account.";
  }
  return null;
}
