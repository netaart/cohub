import { wechatBaseUrl, type Connections } from "@cohub/core/connections";
import { getSessionChannelLabelSystemKey } from "@cohub/core/labels/session-channel";
import { labels, spaceChannels, userChannels, userConnections } from "@cohub/db";
import type { Connection, ConnectorId } from "@cohub/protocol";
import { asc, eq, inArray } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

type Db = PostgresJsDatabase<Record<string, unknown>>;
type Redis = { renamenx(from: string, to: string): Promise<number>; exists(key: string): Promise<number> };
type Channel = typeof userChannels.$inferSelect;
type Credentials = Record<string, string | undefined>;

type SignIn =
  | { connector: ConnectorId; fields: Record<string, string> }
  | { connector: ConnectorId; accessToken: string; settings: Record<string, string> };

export type ChannelMigrationOutcome = {
  channelId: string;
  provider: string;
  result: "migrated" | "merged" | "already" | "skipped" | "failed";
  detail?: string;
};

/** What the gateway keyed by Space channel and now keys by connection; without it WeChat replays or loses its place. */
const LISTENER_STATE: Record<string, string[]> = {
  wechat: ["sync_buf", "context_tokens", "context_token_index"],
  qq: ["session"],
};

function signInOf(provider: string, credentials: Credentials): SignIn | string {
  const need = (...keys: string[]) => keys.find((key) => !credentials[key]?.trim());
  switch (provider) {
    case "feishu": {
      const missing = need("appId", "appSecret");
      if (missing) return `has no ${missing}`;
      return { connector: "feishu_bot", fields: { brand: credentials.brand === "lark" ? "lark" : "feishu", appId: credentials.appId as string, appSecret: credentials.appSecret as string } };
    }
    case "discord":
      return credentials.token?.trim() ? { connector: "discord_bot", fields: { token: credentials.token } } : "has no token";
    case "qq": {
      const missing = need("appId", "clientSecret");
      if (missing) return `has no ${missing}`;
      if (credentials.baseUrl || credentials.tokenBaseUrl) return "uses a custom QQ API host, which connections do not support";
      return { connector: "qq_bot", fields: { appId: credentials.appId as string, clientSecret: credentials.clientSecret as string } };
    }
    case "wechat": {
      const missing = need("token", "accountId");
      if (missing) return `has no ${missing}: scan the code again from Connections`;
      return {
        connector: "wechat",
        accessToken: credentials.token as string,
        settings: {
          accountId: credentials.accountId as string,
          baseUrl: wechatBaseUrl(credentials.baseUrl),
          ...(credentials.userId ? { userId: credentials.userId } : {}),
        },
      };
    }
    default:
      return `provider ${provider} has no connector`;
  }
}

/**
 * Moves v2.user_channels into v2.user_connections under the same ids, so Space channels, their Chats and labels stay
 * attached. Each sign-in is checked with its service; a channel it refuses stays behind for its owner to connect again.
 * Runs once the release that reads connections is deployed; until then those channels are not listened on.
 * Safe to repeat: channels already moved are left alone.
 */
export async function migrateChannels(input: { db: Db; connections: Connections; redis: Redis; dryRun?: boolean }): Promise<ChannelMigrationOutcome[]> {
  const { db, connections, redis } = input;
  const channels = await db.select().from(userChannels).orderBy(asc(userChannels.createdAt));
  if (channels.length === 0) return [];
  const moved = new Set((await db.select({ id: userConnections.id }).from(userConnections).where(inArray(userConnections.id, channels.map((channel) => channel.id)))).map((row) => row.id));
  const outcomes: ChannelMigrationOutcome[] = [];

  for (const channel of channels) {
    const outcome = (result: ChannelMigrationOutcome["result"], detail?: string) =>
      outcomes.push({ channelId: channel.id, provider: channel.provider, result, ...(detail ? { detail } : {}) });
    if (moved.has(channel.id)) {
      outcome("already");
      continue;
    }
    const signIn = signInOf(channel.provider, (channel.credentials ?? {}) as Credentials);
    if (typeof signIn === "string") {
      outcome("skipped", signIn);
      continue;
    }
    if (input.dryRun) {
      outcome("migrated", `would connect as ${signIn.connector}`);
      continue;
    }
    try {
      const bound = await db.select({ id: spaceChannels.id }).from(spaceChannels).where(eq(spaceChannels.connectionId, channel.id));
      await moveListenerState(redis, channel.provider, bound.map((row) => row.id), channel.id);
      const connection = "fields" in signIn
        ? await connections.create({ id: channel.id, userId: channel.userUuid, ...signIn })
        : await connections.adopt({ id: channel.id, userId: channel.userUuid, ...signIn });
      if (connection.id === channel.id) {
        outcome("migrated");
        continue;
      }
      await moveListenerState(redis, channel.provider, [channel.id], connection.id);
      await mergeInto(db, channel, connection);
      outcome("merged", `the account was already connected as ${connection.id}`);
    } catch (error) {
      outcome("failed", error instanceof Error ? error.message : String(error));
    }
  }
  return outcomes;
}

/** The owner had already connected this account: its Space channels and labels move to that connection. */
async function mergeInto(db: Db, channel: Channel, connection: Connection) {
  await db.transaction(async (tx) => {
    await tx.update(spaceChannels).set({ connectionId: connection.id }).where(eq(spaceChannels.connectionId, channel.id));
    await tx.update(labels).set({ name: connection.id, slug: connection.id, systemKey: getSessionChannelLabelSystemKey(connection.id) })
      .where(eq(labels.systemKey, getSessionChannelLabelSystemKey(channel.id)));
  });
}

/** Runs before the connection can be listened on, so its listener starts from where the old one stopped. */
async function moveListenerState(redis: Redis, provider: string, from: string[], to: string) {
  for (const id of from) {
    for (const suffix of LISTENER_STATE[provider] ?? []) {
      const key = `gateway:${provider}:${id}:${suffix}`;
      if (await redis.exists(key)) await redis.renamenx(key, `gateway:${provider}:${to}:${suffix}`);
    }
  }
}
