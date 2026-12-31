import {
  COHUB_BILLING_CREDIT_UNITS,
  type BillingOperations,
  type BillingWalletCredit,
  type BillingWalletOrder,
} from "@cohub/billing";
import { contributions } from "@cohub/db";
import { isUuidLike } from "@cohub/protocol";
import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { giftContribution } from "../gifts/index.js";
import { readUsageReason } from "../model-usage/reason.js";
import { spaceWalletCustomerId } from "../space-wallet/customer.js";
import { MAX_TRANSFER_PIECES, spaceWalletTransferOps } from "../space-wallet/transfer.js";

export type Contribution = typeof contributions.$inferInsert;
type Window = { from?: string; to: string };
type Write = (rows: Contribution[]) => Promise<void>;
const units = COHUB_BILLING_CREDIT_UNITS.usdMicroCent.unitsPerUsd;

export async function saveContributions(db: PostgresJsDatabase<Record<string, unknown>>, rows: Contribution[]) {
  if (!rows.length) return [];
  const parts = sql`(${contributions.creditParts} || excluded.credit_parts)`;
  return db.insert(contributions).values(rows).onConflictDoUpdate({
    target: [contributions.source, contributions.sourceId],
    set: {
      creditParts: parts,
      amount: sql`case when excluded.amount = 0 then 0 else
        (select sum(value::bigint) from jsonb_each_text(${parts})) end`,
      settledAt: sql`greatest(${contributions.settledAt}, excluded.settled_at)`,
      appId: sql`case when ${contributions.appId} = excluded.app_id then excluded.app_id end`,
    },
    setWhere: sql`${contributions.amount} > 0 and ${contributions.recipientSpaceId} = excluded.recipient_space_id
      and ${contributions.senderId} = excluded.sender_id
      and (excluded.amount = 0 or not (${contributions.creditParts} @> excluded.credit_parts))`,
  }).returning({ sender: contributions.senderId, user: contributions.recipientUserId, space: contributions.recipientSpaceId });
}

async function batches<T>(items: T[], project: (item: T) => Promise<Contribution | null>, write: Write) {
  for (let offset = 0; offset < items.length; offset += 100) {
    const rows: Contribution[] = [];
    const page = items.slice(offset, offset + 100);
    for (let i = 0; i < page.length; i += 4) {
      const batch = await Promise.all(page.slice(i, i + 4).map(project));
      for (const row of batch) if (row) rows.push(row);
    }
    if (rows.length) await write(rows);
  }
}

export async function syncGifts(billing: Pick<BillingOperations, "listGiftRedemptions" | "getRedemptionCode">, window: Window, write: Write) {
  for (let page = 1; ; page++) {
    const result = await billing.listGiftRedemptions({ ...window, page });
    const distinct = new Map(result.items.map((item) => [item.codeId, item]));
    await batches([...distinct.values()], async ({ codeId, userId, redeemedAt }) => {
      const code = await billing.getRedemptionCode(codeId);
      const gift = code && giftContribution(code);
      if (!gift || !userId || gift.issuerId === userId || (gift.recipientId && gift.recipientId !== userId)) return null;
      return {
        source: "gift", sourceId: codeId, senderId: gift.issuerId, recipientUserId: userId,
        amount: BigInt(Math.round(gift.amountUsd * units)), settledAt: new Date(redeemedAt),
      };
    }, write);
    if (!result.hasMore) break;
  }
}

function checkout(order: BillingWalletOrder, amount: bigint, creditParts?: Record<string, number>): Contribution | null {
  if (!isUuidLike(order.spaceId) || order.userId !== spaceWalletCustomerId(order.spaceId)) return null;
  return {
    source: "checkout", sourceId: order.id, senderId: order.actorUserId, recipientSpaceId: order.spaceId,
    appId: isUuidLike(order.appId) ? order.appId : null, amount, creditParts, settledAt: new Date(order.paidAt),
  };
}

type Wallet = Pick<BillingOperations, "listWalletCredits" | "listWalletRefunds" | "getWalletOrder">;

async function walletContribution(wallet: Wallet, credits: BillingWalletCredit[]): Promise<Contribution | null> {
  const first = credits[0];
  const latest = credits.at(-1);
  if (!first || !latest || credits.some((row) => row.customerId !== first.customerId || !Number.isSafeInteger(row.amount) || row.amount <= 0)) return null;
  const creditParts = Object.fromEntries(credits.map((row) => [row.id, row.amount]));
  const amount = Object.values(creditParts).reduce((sum, part) => sum + BigInt(part), 0n);
  if (first.source === "order") {
    const order = await wallet.getWalletOrder(first.sourceId);
    if (!order || order.refunded || order.id !== first.sourceId || first.customerId !== order.customerId) return null;
    return checkout(order, amount, creditParts);
  }

  const [, , spaceId, id] = first.sourceId.split(":");
  if (!isUuidLike(spaceId) || !isUuidLike(id)) return null;
  const ops = spaceWalletTransferOps(spaceId, id);
  const { actorUserId, attribution } = readUsageReason(first.reason);
  if (!actorUserId || ops.sourceId !== first.sourceId) return null;
  const pieces = new Set<number>();
  let appId = attribution?.kind === "app" && isUuidLike(attribution.id) ? attribution.id : null;
  for (const row of credits) {
    const tags = readUsageReason(row.reason);
    if (tags.attribution?.id !== appId) appId = null;
    const index = Number(row.operationId?.split(":").at(-1));
    if (!Number.isInteger(index) || index < 0 || index >= MAX_TRANSFER_PIECES || row.operationId !== ops.credit(index) ||
      pieces.has(index) || tags.actorUserId !== actorUserId) return null;
    pieces.add(index);
  }
  return {
    source: "transfer", sourceId: first.sourceId, senderId: actorUserId, recipientSpaceId: spaceId,
    appId, amount, creditParts, settledAt: new Date(latest.createdAt),
  };
}

export async function syncWallet(wallet: Wallet, window: Window, write: Write) {
  for (let page = 1; ; page++) {
    const result = await wallet.listWalletCredits({ ...window, page });
    const groups = new Map<string, BillingWalletCredit[]>();
    for (const credit of result.items) {
      if (credit.source === "manual" && !credit.sourceId.startsWith("cohub:swt:")) continue;
      const group = groups.get(credit.sourceId) ?? [];
      if (!group.some((row) => row.id === credit.id)) group.push(credit);
      groups.set(credit.sourceId, group);
    }
    await batches([...groups.values()], (items) => walletContribution(wallet, items), write);
    if (!result.hasMore) break;
  }
  for (let page = 1; ; page++) {
    const result = await wallet.listWalletRefunds({ ...window, page });
    const rows = result.items.filter((order) => order.refunded).map((order) => checkout(order, 0n));
    await write(rows.filter((row): row is Contribution => row !== null));
    if (!result.hasMore) break;
  }
}
