import { CONNECTORS } from "@cohub/core/connections";
import { spaceChannels, userConnections } from "@cohub/db";
import { and, eq, inArray } from "drizzle-orm";
import { connections } from "./connections.js";
import { db } from "./db/index.js";
import { redisCommandClient as redis } from "./redis.js";

type Account = typeof userConnections.$inferSelect;
const eventScopes = CONNECTORS.feishu.events?.["mail.received"]?.scopes;
const enabled = (account: Account) => eventScopes?.every((scope) => account.scopes.includes(scope));
const sameApp = (a: Account, b: Account) =>
  !!a.settings.appId && a.settings.appId === b.settings.appId && (a.settings.brand ?? "feishu") === (b.settings.brand ?? "feishu");
const checking = new Map<string, Promise<Set<string>>>();
function accessible(account: Account) {
  const current = checking.get(account.id);
  if (current) return current;
  const request = connections.listChats(account.userId, account.id)
    .then((items) => new Set(items.map(({ id }) => id)))
    .finally(() => checking.delete(account.id));
  checking.set(account.id, request);
  return request;
}

export async function syncMailSubscriptions(id: string) {
  const [account] = await db
    .select()
    .from(userConnections)
    .where(and(eq(userConnections.id, id), eq(userConnections.connector, "feishu"), eq(userConnections.status, "active")));
  if (!account || !enabled(account)) return "Enable mail events on the Feishu connection";
  const channels = await db.select({ scope: spaceChannels.scope }).from(spaceChannels).where(eq(spaceChannels.connectionId, id));
  const wanted = new Set(channels.flatMap((channel) => channel.scope ?? []));
  const owned = `connections:mail:managed:${id}`;
  const run = (action: string, mailbox: string) => connections.run({ id, userId: account.userId, action, input: { mailbox } });
  const active = await redis.smembers(owned);
  let problem: string | null = null;
  for (const address of active) {
    if (wanted.has(address)) continue;
    try {
      await run("unsubscribe_mail_events", address);
      await redis.srem(owned, address);
    } catch {
      problem = "Could not remove a previous mail subscription";
    }
  }
  if (!wanted.size) return problem;
  const bots = await db
    .select({ account: userConnections })
    .from(userConnections)
    .innerJoin(spaceChannels, eq(spaceChannels.connectionId, userConnections.id))
    .where(and(eq(userConnections.userId, account.userId), eq(userConnections.connector, "feishu_bot"), eq(userConnections.status, "active")));
  if (!bots.some((bot) => sameApp(account, bot.account))) return "Bind this app's Feishu Bot to a Space for mail events";
  const allowed = await accessible(account);
  for (const address of wanted) {
    if (!allowed.has(address)) {
      problem = "Mailbox access unavailable. Review the selected mailboxes";
      continue;
    }
    try {
      const status = (await run("get_mail_subscription", address)) as { event_types?: number[] };
      if (!status.event_types?.includes(1)) {
        await run("subscribe_mail_events", address);
        await redis.sadd(owned, address);
      }
    } catch {
      problem = "Could not subscribe to a mailbox. Check mail permissions";
    }
  }
  await redis.expire(owned, 7 * 24 * 3600);
  return problem;
}

export async function mailTargets(botId: string, mailbox: string, subscribers: string[]) {
  if (!subscribers.length) return [];
  const [bot] = await db
    .select({ account: userConnections })
    .from(userConnections)
    .innerJoin(spaceChannels, eq(spaceChannels.connectionId, userConnections.id))
    .where(and(eq(userConnections.id, botId), eq(userConnections.connector, "feishu_bot"), eq(userConnections.status, "active")))
    .limit(1);
  if (!bot) return [];
  const candidates = await db
    .select({ account: userConnections, channel: spaceChannels })
    .from(userConnections)
    .innerJoin(spaceChannels, eq(spaceChannels.connectionId, userConnections.id))
    .where(
      and(
        eq(userConnections.connector, "feishu"),
        eq(userConnections.userId, bot.account.userId),
        eq(userConnections.status, "active"),
        inArray(userConnections.accountId, subscribers),
      ),
    );
  const eligible = candidates.filter(({ account, channel }) => sameApp(account, bot.account) && enabled(account) && channel.scope?.includes(mailbox));
  const targets: { id: string; spaceId: string }[] = [];
  let failure: PromiseRejectedResult | undefined;
  for (let offset = 0; offset < eligible.length; offset += 4) {
    const checked = await Promise.allSettled(eligible.slice(offset, offset + 4).map(async ({ account, channel }) => {
      if ((await accessible(account)).has(mailbox)) targets.push({ id: account.id, spaceId: channel.spaceId });
    }));
    failure ??= checked.find((result) => result.status === "rejected");
  }
  if (failure && !targets.length) throw failure.reason;
  return targets;
}
