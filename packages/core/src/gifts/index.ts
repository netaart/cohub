import {
  COHUB_BILLING_USAGE_TYPES,
  type BillingGiftCatalog,
  type BillingOperations,
  type BillingRedemptionCode,
  type BillingRedemptionCodeMeta,
} from "@cohub/billing";
import { GIFT_MESSAGE_MAX_LENGTH, type GiftNoticeEvent, type GiftRecoverJobData, type GiftState } from "@cohub/protocol";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  balanceTransferAllowance,
  isPermanentBillingError,
  withBalanceTransferLock,
  type BalanceTransferGuard,
  type BalanceTransferRedis,
} from "../balance-transfer.js";
import type { NotifyItem } from "../notifications/inbox.js";

export type GiftErrorCode =
  | "gift_unavailable"
  | "gift_product_invalid"
  | "gift_recipient_invalid"
  | "gift_insufficient"
  | "gift_busy"
  | "gift_conflict"
  | "gift_not_found"
  | "gift_pending"
  | "gift_closed"
  | "gift_own";

export class GiftError extends Error {
  constructor(readonly code: GiftErrorCode, message: string) {
    super(message);
    this.name = "GiftError";
  }
}

export type GiftJob = Omit<GiftRecoverJobData, "trace">;

export type GiftRecord = {
  id: string;
  requestId: string;
  issuerId: string;
  recipientId: string | null;
  productKey: string;
  amountUsd: number;
  message: string | null;
  state: GiftState;
  claimantId: string | null;
  claimedAt: string | null;
  createdAt: string;
  code: string | null;
};

export type GiftEvent =
  | { type: "redeemed"; gift: GiftRecord; recipientId: string; late: boolean }
  | { type: "refunded"; gift: GiftRecord };

const SEND = COHUB_BILLING_USAGE_TYPES.giftSend;
const META = {
  request: "cohub_gift_request",
  issuer: "cohub_gift_issuer",
  recipient: "cohub_gift_recipient",
  product: "cohub_gift_product",
  amount: "cohub_gift_amount_usd",
  message: "cohub_gift_message",
  seal: "cohub_gift_seal",
} as const;
const SOURCE_PREFIX = "cohub:gift:";
const RECLAIMED = "cohub_gift_reclaimed";
const SETTLED_CACHE_MAX = 2_000;
const ORDER_CACHE_MAX = 20_000;

export const giftOps = (requestId: string) => ({
  debit: `gift:${requestId}:debit`,
  item: `gift:${requestId}:item`,
  refund: `gift:${requestId}:refund`,
});

export const giftSourceId = (codeId: string) => `${SOURCE_PREFIX}${codeId}`;
export const giftIdFromSource = (sourceId: string | null) => sourceId?.startsWith(SOURCE_PREFIX) ? sourceId.slice(SOURCE_PREFIX.length) : null;

export function giftNotices(event: GiftEvent): NotifyItem<"gift">[] {
  const { gift } = event;
  const notice = (recipientId: string, actorId: string | null, giftEvent: GiftNoticeEvent, message: string | null = null): NotifyItem<"gift"> => ({
    recipientId,
    kind: "gift",
    groupKey: `gift:${gift.id}`,
    actorId,
    payload: { event: giftEvent, amountUsd: gift.amountUsd, message },
  });
  if (event.type === "refunded") return [notice(gift.issuerId, gift.recipientId, "refunded")];
  if (event.recipientId === gift.issuerId) return [];
  if (!gift.recipientId) return [notice(gift.issuerId, event.recipientId, "claimed")];
  return [
    notice(event.recipientId, gift.issuerId, "received", gift.message),
    ...(event.late ? [notice(gift.issuerId, event.recipientId, "delivered")] : []),
  ];
}

export function normalizeGiftMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? [...text].slice(0, GIFT_MESSAGE_MAX_LENGTH).join("") : null;
}

const sameCode = (left: string, right: string) => {
  const digest = (value: string) => createHash("sha256").update(value.trim()).digest();
  return timingSafeEqual(digest(left), digest(right));
};

type Parsed = Omit<GiftRecord, "state" | "claimantId" | "claimedAt" | "code"> & { sealed: string | null };

function parse(code: BillingRedemptionCode): Parsed | null {
  const meta = code.meta;
  const text = (key: string) => (typeof meta[key] === "string" && meta[key] ? (meta[key] as string) : null);
  const requestId = text(META.request);
  const issuerId = text(META.issuer);
  const productKey = text(META.product);
  const amountUsd = Number(meta[META.amount]);
  if (!requestId || !issuerId || !productKey || !Number.isFinite(amountUsd) || amountUsd <= 0) return null;
  return {
    id: code.id,
    requestId,
    issuerId,
    recipientId: text(META.recipient),
    productKey,
    amountUsd,
    message: text(META.message),
    createdAt: code.createdAt,
    sealed: text(META.seal),
  };
}

export function giftContribution(code: BillingRedemptionCode) {
  const parsed = parse(code);
  if (!parsed || !code.redeemedCount) return null;
  const { issuerId, recipientId, amountUsd } = parsed;
  return { issuerId, recipientId, amountUsd };
}

export function createGifts(input: {
  billing: BillingOperations;
  redis: BalanceTransferRedis;
  seal: (code: string) => string;
  unseal: (sealed: string) => string;
  scheduleRecovery: (job: GiftJob) => Promise<unknown>;
  onEvent?: (event: GiftEvent) => Promise<unknown> | unknown;
  warn?: (message: string, context: Record<string, unknown>) => void;
}) {
  const { billing, redis } = input;
  const settledCache = new Map<string, GiftRecord>();
  const orderCodes = new Map<string, string | null>();
  const configured = () => billing.status.configured;

  const withLock = <T>(userId: string, run: (guard: BalanceTransferGuard) => Promise<T>) =>
    withBalanceTransferLock(redis, userId, () => new GiftError("gift_busy", "Another balance transfer is in progress"), run);

  const emit = (event: GiftEvent) =>
    void Promise.resolve()
      .then(() => input.onEvent?.(event))
      .catch((error) => input.warn?.("Gift event hook failed", { giftId: event.gift.id, type: event.type, error }));

  async function view(code: BillingRedemptionCode, parsed: Parsed): Promise<GiftRecord> {
    const { sealed, ...base } = parsed;
    if (code.redeemedCount > 0) {
      const redemption = await billing.getCodeRedemption(code.id);
      const claimantId = redemption?.userId ?? null;
      const record: GiftRecord = {
        ...base,
        state: "claimed",
        claimantId,
        claimedAt: redemption?.redeemedAt ?? null,
        code: null,
      };
      if (redemption) remember(record);
      return record;
    }
    if (code.status === "revoked" || code.status === "archived") {
      const record: GiftRecord = { ...base, state: code.revokeReasonCode === RECLAIMED ? "reclaimed" : "refunded", claimantId: null, claimedAt: null, code: null };
      remember(record);
      return record;
    }
    const available = code.status === "active" && !base.recipientId;
    return {
      ...base,
      state: available ? "available" : "pending",
      claimantId: null,
      claimedAt: null,
      code: available && sealed ? input.unseal(sealed) : null,
    };
  }

  function remember(record: GiftRecord) {
    if (settledCache.size >= SETTLED_CACHE_MAX) settledCache.delete(settledCache.keys().next().value as string);
    settledCache.set(record.id, record);
  }

  async function load(codeId: string): Promise<{ code: BillingRedemptionCode; parsed: Parsed } | null> {
    const code = await billing.getRedemptionCode(codeId);
    const parsed = code ? parse(code) : null;
    return code && parsed ? { code, parsed } : null;
  }

  async function get(codeId: string): Promise<GiftRecord | null> {
    const cached = settledCache.get(codeId);
    if (cached) return cached;
    const loaded = await load(codeId);
    return loaded ? view(loaded.code, loaded.parsed) : null;
  }

  async function refund(job: GiftJob, guard: BalanceTransferGuard, announce = false): Promise<GiftRecord | null> {
    const loaded = await load(job.codeId);
    if (loaded && loaded.code.redeemedCount > 0) return view(loaded.code, loaded.parsed);
    if (loaded && loaded.code.status !== "revoked" && loaded.code.status !== "archived") {
      await billing.revokeRedemptionCode({ codeId: job.codeId, reason: "Gift returned to sender" });
    }
    // Revoke and redeem lock the same code row, so a redemption either landed before the revoke or never will.
    const after = await load(job.codeId);
    if (after && after.code.redeemedCount > 0) return view(after.code, after.parsed);
    const ops = giftOps(job.requestId);
    const consumption = await billing.getUsageConsumption({ userId: job.userId, operationId: ops.debit });
    const remaining = consumption ? Math.round((consumption.amountUsd - consumption.reversedUsd) * 1e8) / 1e8 : 0;
    if (remaining > 0) {
      await guard();
      await billing.reverseUsage({ userId: job.userId, originalOperationId: ops.debit, operationId: ops.refund, amountUsd: remaining, reason: "Gift card returned" });
      input.warn?.("Gift refunded", { giftId: job.codeId, userId: job.userId, amountUsd: remaining });
    }
    const record = after ? await view(after.code, after.parsed) : null;
    if (announce && record?.state === "refunded" && remaining > 0) emit({ type: "refunded", gift: record });
    return record;
  }

  async function retire(codeId: string, code: BillingRedemptionCode, parsed: Parsed): Promise<GiftRecord> {
    if (code.redeemedCount === 0 && code.status !== "revoked" && code.status !== "archived") {
      await billing.revokeRedemptionCode({ codeId, reason: "Superseded by a retried request" });
      return view({ ...code, status: "revoked" }, parsed);
    }
    return view(code, parsed);
  }

  async function settle(
    job: GiftJob,
    mode: "complete" | "refund",
    guard: BalanceTransferGuard,
    { known, late = false }: { known?: { code: string }; late?: boolean } = {},
  ): Promise<GiftRecord | null> {
    const back = () => refund(job, guard, late);
    const loaded = await load(job.codeId);
    if (!loaded) throw new Error(`Gift code ${job.codeId} not found`);
    const { code, parsed } = loaded;
    if (parsed.issuerId !== job.userId || parsed.requestId !== job.requestId) {
      throw new GiftError("gift_conflict", "Gift does not belong to this request");
    }
    const ops = giftOps(job.requestId);
    const consumption = await billing.getUsageConsumption({ userId: job.userId, operationId: ops.debit });
    if (!consumption) return mode === "refund" ? back() : view(code, parsed);
    // A retried request can leave an earlier code behind; the debit belongs to the code it names.
    const covered = await billing.sumTransactions({ userId: job.userId, operationId: ops.debit });
    const owner = giftIdFromSource(covered.sourceId ?? null);
    if (owner && owner !== job.codeId) return retire(job.codeId, code, parsed);
    const claimable = code.status === "active" && !parsed.recipientId;
    if (consumption.reversedUsd > 0 || (mode === "refund" && !claimable) || code.status === "revoked" || code.status === "archived") {
      return back();
    }
    if (covered.consumeUsd < consumption.amountUsd) return back();

    let current = code;
    if (current.status === "draft") {
      if (!parsed.sealed) return back();
      try {
        await guard();
        await billing.addRedemptionCodeItem({ codeId: job.codeId, productKey: parsed.productKey, operationId: ops.item });
        await billing.activateRedemptionCode(job.codeId);
      } catch (error) {
        if (isPermanentBillingError(error)) return back();
        throw error;
      }
      current = { ...current, status: "active" };
    }
    if (parsed.recipientId && current.redeemedCount === 0) {
      const raw = known?.code ?? (parsed.sealed ? input.unseal(parsed.sealed) : null);
      if (!raw) return back();
      try {
        await guard();
        await billing.redeemCode({ userId: parsed.recipientId, code: raw });
      } catch (error) {
        if (!isPermanentBillingError(error)) throw error;
        const after = await load(job.codeId);
        if (!after || after.code.redeemedCount === 0) return back();
      }
      const delivered = await get(job.codeId);
      if (delivered) emit({ type: "redeemed", gift: delivered, recipientId: parsed.recipientId, late });
      return delivered;
    }
    return view(current, parsed);
  }

  async function debitedCodeId(requestId: string, userId: string): Promise<string | null> {
    const totals = await billing.sumTransactions({ userId, operationId: giftOps(requestId).debit });
    const fromDebit = giftIdFromSource(totals.sourceId ?? null);
    if (fromDebit) return fromDebit;
    const codes = await billing.findRedemptionCodes({ [META.request]: requestId, [META.issuer]: userId });
    return codes.filter((code) => code.status !== "revoked").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.id ?? null;
  }

  async function catalog(): Promise<BillingGiftCatalog> {
    return configured() ? billing.getGiftCatalog() : { products: [], payment: { available: false, reason: "Billing is not configured" } };
  }

  async function issue(request: {
    requestId: string;
    userId: string;
    productKey: string;
    message?: string | null;
    recipientId?: string | null;
    recipientLabel?: string | null;
  }): Promise<GiftRecord> {
    if (!configured()) throw new GiftError("gift_unavailable", "Gift cards are unavailable");
    if (request.recipientId === request.userId) throw new GiftError("gift_recipient_invalid", "You cannot send a gift to yourself");
    const message = normalizeGiftMessage(request.message);
    const ops = giftOps(request.requestId);

    return withLock(request.userId, async (guard) => {
      const existing = await billing.getUsageConsumption({ userId: request.userId, operationId: ops.debit });
      if (existing) {
        const codeId = await debitedCodeId(request.requestId, request.userId);
        const loaded = codeId ? await load(codeId) : null;
        if (!loaded) throw new GiftError("gift_pending", "This gift is still being prepared");
        if (loaded.parsed.productKey !== request.productKey || loaded.parsed.recipientId !== (request.recipientId ?? null)) {
          throw new GiftError("gift_conflict", "This request ID was used for a different gift");
        }
        const settled = await settle({ requestId: request.requestId, userId: request.userId, codeId: loaded.code.id }, "complete", guard);
        if (!settled) throw new GiftError("gift_pending", "This gift is still being prepared");
        return settled;
      }

      const product = billing.resolveGiftProduct
        ? await billing.resolveGiftProduct(request.productKey)
        : (await catalog()).products.find((item) => item.productKey === request.productKey);
      if (!product || product.productKey !== request.productKey || !Number.isFinite(product.amountUsd) || product.amountUsd <= 0) {
        throw new GiftError("gift_product_invalid", "This gift card is not available");
      }
      const [allowanceUsd, preview] = await Promise.all([
        balanceTransferAllowance(billing, request.userId),
        billing.preflightUsage({ userId: request.userId, usageType: SEND, estimatedAmountUsd: product.amountUsd }),
      ]);
      if (product.amountUsd > allowanceUsd || !preview.allowed) {
        throw new GiftError("gift_insufficient", "Not enough paid balance for this gift");
      }

      const meta: BillingRedemptionCodeMeta = {
        [META.request]: request.requestId,
        [META.issuer]: request.userId,
        [META.product]: product.productKey,
        [META.amount]: product.amountUsd,
        ...(request.recipientId ? { [META.recipient]: request.recipientId } : {}),
        ...(message ? { [META.message]: message } : {}),
      };
      const created = await billing.createRedemptionCode({
        name: `Cohub gift $${product.amountUsd}`,
        meta,
        allowedUserIds: request.recipientId ? [request.recipientId] : undefined,
      });
      const job: GiftJob = { requestId: request.requestId, userId: request.userId, codeId: created.codeId };
      await input.scheduleRecovery(job);
      await billing.updateRedemptionCodeMeta({ codeId: created.codeId, meta: { [META.seal]: input.seal(created.code) } });
      await guard();
      try {
        await billing.recordUsage({
          userId: request.userId,
          amountUsd: product.amountUsd,
          usageType: SEND,
          sourceId: giftSourceId(created.codeId),
          operationId: ops.debit,
          reason: request.recipientLabel ? `Gift to "${request.recipientLabel}"` : "Gift card",
        });
      } catch (error) {
        input.warn?.("Gift debit failed", { giftId: created.codeId, userId: request.userId, error });
        if (isPermanentBillingError(error)) {
          await billing.revokeRedemptionCode({ codeId: created.codeId, reason: "Gift debit failed" }).catch(() => undefined);
          throw error;
        }
        return pendingRecord(created.codeId, request, product.amountUsd, message);
      }
      try {
        const settled = await settle(job, "complete", guard, { known: { code: created.code } });
        return settled ?? pendingRecord(created.codeId, request, product.amountUsd, message);
      } catch (error) {
        if (error instanceof GiftError) throw error;
        input.warn?.("Gift completion deferred", { giftId: created.codeId, userId: request.userId, error });
        return pendingRecord(created.codeId, request, product.amountUsd, message);
      }
    });
  }

  function pendingRecord(
    codeId: string,
    request: { requestId: string; userId: string; productKey: string; recipientId?: string | null },
    amountUsd: number,
    message: string | null,
  ): GiftRecord {
    return {
      id: codeId,
      requestId: request.requestId,
      issuerId: request.userId,
      recipientId: request.recipientId ?? null,
      productKey: request.productKey,
      amountUsd,
      message,
      state: "pending",
      claimantId: null,
      claimedAt: null,
      createdAt: new Date().toISOString(),
      code: null,
    };
  }

  async function redeemFor(codeId: string, userId: string, code: string): Promise<GiftRecord> {
    try {
      await billing.redeemCode({ userId, code });
    } catch (error) {
      if (!isPermanentBillingError(error)) throw error;
      const after = await get(codeId);
      if (after?.claimantId === userId) return after;
      if (after && after.state !== "available") throw new GiftError("gift_closed", "This gift has already been claimed");
      throw error;
    }
    const record = await get(codeId);
    if (!record) throw new GiftError("gift_not_found", "Gift not found");
    emit({ type: "redeemed", gift: record, recipientId: userId, late: false });
    return record;
  }

  async function claim(request: { codeId: string; code: string; userId: string }): Promise<GiftRecord> {
    const loaded = await load(request.codeId);
    const raw = loaded?.parsed.sealed ? input.unseal(loaded.parsed.sealed) : null;
    if (!loaded || !raw || !sameCode(request.code, raw)) throw new GiftError("gift_not_found", "Gift not found");
    const record = await view(loaded.code, loaded.parsed);
    if (record.claimantId === request.userId) return record;
    if (record.recipientId && record.recipientId !== request.userId) throw new GiftError("gift_not_found", "Gift not found");
    if (record.state === "pending") throw new GiftError("gift_pending", "This gift is still being prepared");
    if (record.state !== "available") throw new GiftError("gift_closed", "This gift is no longer available");
    if (record.issuerId === request.userId) throw new GiftError("gift_own", "This is your own gift; take it back instead");
    return redeemFor(request.codeId, request.userId, raw);
  }

  async function reclaim(request: { codeId: string; userId: string }): Promise<GiftRecord> {
    const loaded = await load(request.codeId);
    if (!loaded || loaded.parsed.issuerId !== request.userId) throw new GiftError("gift_not_found", "Gift not found");
    const record = await view(loaded.code, loaded.parsed);
    if (record.state !== "available" && record.state !== "reclaimed") throw new GiftError("gift_closed", "This gift can no longer be taken back");
    const job = { requestId: loaded.parsed.requestId, userId: request.userId, codeId: request.codeId };
    return withLock(request.userId, async (guard) => {
      if (record.state === "available") {
        await input.scheduleRecovery(job);
        await billing.revokeRedemptionCode({ codeId: request.codeId, reason: "Taken back by the sender", reasonCode: RECLAIMED });
      }
      const settled = await refund(job, guard);
      if (!settled) throw new GiftError("gift_not_found", "Gift not found");
      return settled;
    });
  }

  async function list(request: { userId: string; cursor?: string | null; limit?: number }) {
    const page = await billing.listBalanceActivities({
      userId: request.userId,
      usageType: SEND,
      cursor: request.cursor ?? null,
      limit: request.limit ?? 20,
      createCustomer: false,
    });
    const ids = [...new Set(page.items.map((item) => giftIdFromSource(item.sourceId)).filter((id): id is string => !!id))];
    const records = await Promise.all(ids.map((id) => get(id).catch((error) => {
      input.warn?.("Gift lookup failed", { giftId: id, error });
      return null;
    })));
    return {
      items: records.filter((record): record is GiftRecord => record?.issuerId === request.userId),
      nextCursor: page.nextCursor,
    };
  }

  async function receivedByOrder(userId: string, orderIds: string[]): Promise<Map<string, GiftRecord>> {
    const found = new Map<string, GiftRecord>();
    if (!configured()) return found;
    const unknown = [...new Set(orderIds.filter((id) => !orderCodes.has(id)))];
    await Promise.all(unknown.map(async (orderId) => {
      const redemption = await billing.findOrderRedemption({ userId, orderId });
      rememberOrder(orderId, redemption?.codeId ?? null);
    }));
    const codeIds = new Set(orderIds.map((id) => orderCodes.get(id)).filter((id): id is string => !!id));
    const records = new Map<string, GiftRecord | null>();
    await Promise.all([...codeIds].map(async (id) => records.set(id, await get(id))));
    for (const id of orderIds) {
      const codeId = orderCodes.get(id);
      const record = codeId ? records.get(codeId) : null;
      if (record) found.set(id, record);
      else if (codeId && records.get(codeId) === null) rememberOrder(id, null);
    }
    return found;
  }

  function rememberOrder(orderId: string, codeId: string | null) {
    if (orderCodes.size >= ORDER_CACHE_MAX) orderCodes.delete(orderCodes.keys().next().value as string);
    orderCodes.set(orderId, codeId);
  }

  return {
    configured,
    catalog,
    allowance: (userId: string) => balanceTransferAllowance(billing, userId),
    issue,
    get,
    claim,
    reclaim,
    list,
    receivedByOrder,
    recover: async (job: GiftJob, mode: "complete" | "refund") => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await withLock(job.userId, (guard) => settle(job, mode, guard, { late: true }));
        } catch (error) {
          if (!(error instanceof GiftError) || error.code !== "gift_busy" || attempt >= 5) throw error;
          await new Promise((resolve) => setTimeout(resolve, 5_000));
        }
      }
    },
  };
}

export type Gifts = ReturnType<typeof createGifts>;
