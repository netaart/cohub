import assert from "node:assert/strict";
import { test } from "node:test";
import { createDisabledBillingOperations, type BillingCreditGrantStatus, type BillingRedemptionCode } from "@cohub/billing";
import { createGifts, GiftError, giftNotices, type GiftEvent } from "./index.js";

const PRODUCT = { productKey: "gift_20", name: "Gift $20", amountUsd: 20, priceUsd: 20 };
const purchased = (amountUsd: number) => [{ grantKind: "purchased", sourceType: "order", status: "active", availableNow: true, remainingAmountUsd: amountUsd, originalAmountUsd: amountUsd } as BillingCreditGrantStatus];
const permanent = (message: string) => Object.assign(new Error(message), { status: 409 });

function setup(options: { failSealOnce?: boolean } = {}) {
  const codes = new Map<string, BillingRedemptionCode & { raw: string; items: string[]; allowed: string[] }>();
  const redemptions = new Map<string, { userId: string; at: string }>();
  const debits = new Map<string, { amountUsd: number; sourceId: string; covered: number }>();
  const reversed = new Map<string, number>();
  const scheduled: string[] = [];
  const events: GiftEvent[] = [];
  const lock = new Map<string, string>();
  let failSeal = options.failSealOnce ?? false;
  const codeOf = (id: string) => {
    const code = codes.get(id);
    if (!code) throw new Error(`Unknown code ${id}`);
    return code;
  };
  let sequence = 0;

  const billing = {
    ...createDisabledBillingOperations(),
    status: { configured: true, provider: "talesofai" as const },
    async getGiftCatalog() { return { products: [PRODUCT], payment: { available: true, reason: null } }; },
    async getCreditStatus() { return { netUsd: 100, globalAvailableUsd: 0, groups: [] }; },
    async listCreditGrants(input: { grantKind: string }) { return input.grantKind === "purchased" ? purchased(100) : []; },
    async sumTransactions(input: { operationId?: string; usageType?: string }) {
      if (input.operationId) {
        const debit = debits.get(input.operationId);
        return { grantUsd: 0, consumeUsd: debit?.covered ?? 0, reversalUsd: 0, sourceId: debit?.covered ? debit.sourceId : null };
      }
      const consumeUsd = input.usageType === "gift.send" ? [...debits.values()].reduce((sum, debit) => sum + debit.covered, 0) : 0;
      const reversalUsd = input.usageType === "gift.send" ? [...reversed.values()].reduce((sum, value) => sum + value, 0) : 0;
      return { grantUsd: 0, consumeUsd, reversalUsd };
    },
    async preflightUsage() { return { allowed: true, tokenType: "usd_micro_cent", estimatedAmountUsd: 20, availableBalance: 0, netBalance: 0, shortfall: 0 }; },
    async recordUsage(input: { operationId: string; amountUsd: number; sourceId: string }) {
      if (!debits.has(input.operationId)) debits.set(input.operationId, { amountUsd: input.amountUsd, sourceId: input.sourceId, covered: input.amountUsd });
      return { tokenType: "usd_micro_cent", amountUsd: input.amountUsd, status: "recorded" as const, response: null };
    },
    async getUsageConsumption(input: { operationId: string }) {
      const debit = debits.get(input.operationId);
      return debit ? { amountUsd: debit.amountUsd, reversedUsd: reversed.get(input.operationId) ?? 0 } : null;
    },
    async reverseUsage(input: { originalOperationId: string; amountUsd: number }) {
      reversed.set(input.originalOperationId, (reversed.get(input.originalOperationId) ?? 0) + input.amountUsd);
      return { amountUsd: input.amountUsd };
    },
    async createRedemptionCode(input: { meta: Record<string, string | number>; allowedUserIds?: string[] }) {
      const id = `code_${++sequence}`;
      codes.set(id, { id, status: "draft", redeemedCount: 0, meta: { ...input.meta }, revokeReasonCode: null, createdAt: new Date(sequence * 1000).toISOString(), raw: `RDM-${id}`, items: [], allowed: input.allowedUserIds ?? [] });
      return { codeId: id, code: `RDM-${id}` };
    },
    async getRedemptionCode(codeId: string) {
      const code = codes.get(codeId);
      return code ? { id: code.id, status: code.status, redeemedCount: code.redeemedCount, meta: { ...code.meta }, revokeReasonCode: code.revokeReasonCode, createdAt: code.createdAt } : null;
    },
    async findRedemptionCodes(meta: Record<string, string | number>) {
      return [...codes.values()].filter((code) => Object.entries(meta).every(([key, value]) => code.meta[key] === value));
    },
    async updateRedemptionCodeMeta(input: { codeId: string; meta: Record<string, string | number> }) {
      if (failSeal) {
        failSeal = false;
        throw new Error("network");
      }
      const code = codeOf(input.codeId);
      if (code.status !== "draft") throw permanent("Only draft redemption codes can be updated");
      Object.assign(code.meta, input.meta);
    },
    async addRedemptionCodeItem(input: { codeId: string; operationId: string }) {
      const code = codeOf(input.codeId);
      if (!code.items.includes(input.operationId)) code.items.push(input.operationId);
    },
    async activateRedemptionCode(codeId: string) {
      codeOf(codeId).status = "active";
    },
    async revokeRedemptionCode(input: { codeId: string; reasonCode?: string }) {
      const code = codeOf(input.codeId);
      code.status = "revoked";
      code.revokeReasonCode = input.reasonCode ?? null;
    },
    async redeemCode(input: { userId: string; code: string }) {
      const code = [...codes.values()].find((item) => item.raw === input.code);
      if (code?.status !== "active" || code.redeemedCount > 0) throw permanent("Redemption failed");
      if (code.allowed.length && !code.allowed.includes(input.userId)) throw permanent("Not allowed");
      code.redeemedCount = 1;
      redemptions.set(code.id, { userId: input.userId, at: new Date().toISOString() });
      return { userId: input.userId, billing: { configured: true, provider: "talesofai" as const }, redeemed: true, codeId: code.id, message: null, redemptionRecordId: "record", itemCount: 1 };
    },
    async getCodeRedemption(codeId: string) {
      const redemption = redemptions.get(codeId);
      return redemption ? { codeId, userId: redemption.userId, orderIds: [`order_${codeId}`], redeemedAt: redemption.at } : null;
    },
  };

  const gifts = createGifts({
    billing,
    redis: {
      async get(key) { return lock.get(key) ?? null; },
      async set(key, value) {
        if (lock.has(key)) return null;
        lock.set(key, value);
        return "OK";
      },
      async eval(_script, _keys, key, token) {
        if (lock.get(String(key)) === String(token)) lock.delete(String(key));
        return 1;
      },
    },
    seal: (code) => `sealed:${code}`,
    unseal: (sealed) => sealed.replace(/^sealed:/, ""),
    scheduleRecovery: async (job) => { scheduled.push(job.codeId); },
    onEvent: (event) => { events.push(event); },
  });
  return { gifts, billing, codes, debits, reversed, scheduled, notices: () => events.flatMap(giftNotices).map((item) => `${item.recipientId}:${item.payload.event}`) };
}

const issue = (gifts: ReturnType<typeof setup>["gifts"], extra: { requestId?: string; recipientId?: string } = {}) =>
  gifts.issue({ requestId: extra.requestId ?? "req-1", userId: "alice", productKey: "gift_20", message: "  Happy   birthday ", recipientId: extra.recipientId });

test("new gifts require a live product, but retries recover the original debit after withdrawal", async () => {
  const { gifts, billing, codes, debits } = setup();
  billing.resolveGiftProduct = async () => null;
  await assert.rejects(issue(gifts), { code: "gift_product_invalid" });
  assert.equal(codes.size, 0);
  assert.equal(debits.size, 0);

  billing.resolveGiftProduct = async () => ({ ...PRODUCT, amountUsd: 15 });
  const gift = await issue(gifts);
  assert.equal(gift.amountUsd, 15);
  assert.equal(debits.get("gift:req-1:debit")?.amountUsd, 15);
  const unavailable = async () => { throw new Error("Catalog unavailable"); };
  billing.resolveGiftProduct = unavailable;
  billing.getGiftCatalog = unavailable;
  assert.equal((await issue(gifts)).id, gift.id);
  assert.equal(codes.size, 1);
});

test("only the first claimant receives a link gift", async () => {
  const { gifts, notices } = setup();
  const gift = await issue(gifts);
  const code = gift.code ?? "";
  await assert.rejects(gifts.claim({ codeId: gift.id, code: "RDM-wrong", userId: "bob" }), (error: unknown) => error instanceof GiftError && error.code === "gift_not_found");
  await assert.rejects(gifts.claim({ codeId: gift.id, code, userId: "alice" }), (error: unknown) => error instanceof GiftError && error.code === "gift_own");

  const claimed = await gifts.claim({ codeId: gift.id, code, userId: "bob" });
  assert.equal(claimed.state, "claimed");
  assert.equal(claimed.claimantId, "bob");
  assert.equal(claimed.code, null);
  assert.equal((await gifts.claim({ codeId: gift.id, code, userId: "bob" })).state, "claimed");
  await assert.rejects(gifts.claim({ codeId: gift.id, code, userId: "carol" }), (error: unknown) => error instanceof GiftError && error.code === "gift_closed");
  await assert.rejects(gifts.reclaim({ codeId: gift.id, userId: "alice" }), (error: unknown) => error instanceof GiftError && error.code === "gift_closed");
  assert.deepEqual(notices(), ["alice:claimed"]);
});

test("taking back an unclaimed gift reverses the original debit", async () => {
  const { gifts, codes, reversed, notices } = setup();
  const gift = await issue(gifts);
  const reclaimed = await gifts.reclaim({ codeId: gift.id, userId: "alice" });
  assert.equal(reclaimed.state, "reclaimed");
  assert.equal(codes.get(gift.id)?.status, "revoked");
  assert.equal(codes.get(gift.id)?.redeemedCount, 0);
  assert.equal(reversed.get("gift:req-1:debit"), 20);
  assert.equal((await gifts.reclaim({ codeId: gift.id, userId: "alice" })).state, "reclaimed");
  await assert.rejects(gifts.claim({ codeId: gift.id, code: gift.code ?? "", userId: "bob" }), (error: unknown) => error instanceof GiftError && error.code === "gift_closed");
  await assert.rejects(gifts.reclaim({ codeId: gift.id, userId: "bob" }), (error: unknown) => error instanceof GiftError && error.code === "gift_not_found");
  assert.deepEqual(notices(), []);
});

test("recovering a code left behind by a retried request never touches the live gift's debit", async () => {
  const { gifts, codes, reversed, scheduled } = setup({ failSealOnce: true });
  await assert.rejects(issue(gifts));
  const live = await issue(gifts);
  assert.equal(live.state, "available");
  const [orphan] = scheduled;
  assert.ok(orphan && orphan !== live.id);

  const retired = await gifts.recover({ requestId: "req-1", userId: "alice", codeId: orphan }, "refund");
  assert.equal(retired?.state, "refunded");
  assert.equal(codes.get(orphan)?.status, "revoked");
  assert.equal(reversed.size, 0);
  assert.equal(codes.get(live.id)?.status, "active");
  assert.equal((await gifts.claim({ codeId: live.id, code: live.code ?? "", userId: "bob" })).state, "claimed");
});
