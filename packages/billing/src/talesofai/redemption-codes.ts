import type { RedemptionCode, RedemptionCodesClient, RedemptionRecord } from "@talesofai-billing/sdk/admin/redemption-codes";
import { ApiError } from "@talesofai-billing/sdk/base";
import type {
  BillingCodeRedemption,
  BillingOperations,
  BillingRedemptionCode,
  BillingRedemptionCodeMeta,
} from "../interfaces.js";

type RedemptionSdk = { admin: { redemptionCodes: RedemptionCodesClient } };

type RedemptionCodeOperations = Pick<
  BillingOperations,
  | "createRedemptionCode"
  | "getRedemptionCode"
  | "findRedemptionCodes"
  | "updateRedemptionCodeMeta"
  | "addRedemptionCodeItem"
  | "activateRedemptionCode"
  | "revokeRedemptionCode"
  | "getCodeRedemption"
  | "findOrderRedemption"
  | "listGiftRedemptions"
>;

const FIND_LIMIT = 20;

function mapMeta(value: Record<string, unknown>): BillingRedemptionCodeMeta {
  const meta: BillingRedemptionCodeMeta = {};
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (typeof entry === "string" || (typeof entry === "number" && Number.isFinite(entry))) meta[key] = entry;
  }
  return meta;
}

function mapCode(code: RedemptionCode): BillingRedemptionCode {
  return {
    id: code.id,
    status: code.status,
    redeemedCount: code.redeemed_count,
    meta: mapMeta(code.meta),
    revokeReasonCode: code.revoke_reason_code,
    createdAt: code.created_at,
  };
}

function mapRecord(record: RedemptionRecord): BillingCodeRedemption {
  return {
    codeId: record.code_id,
    userId: record.external_user_id_snapshot,
    orderIds: record.items_snapshot.flatMap((item) => (item.order_id ? [item.order_id] : [])),
    redeemedAt: record.redeemed_at,
  };
}

export function createRedemptionCodeOperations(input: { sdk: RedemptionSdk; businessKey: string }): RedemptionCodeOperations {
  const codes = input.sdk.admin.redemptionCodes;
  return {
    async createRedemptionCode({ name, meta, allowedUserIds }) {
      const response = await codes.create({
        name,
        max_redemptions: 1,
        meta,
        ...(allowedUserIds?.length ? { allowed_user_mode: "allowlist" as const, allowed_external_user_ids: allowedUserIds } : {}),
      });
      return { codeId: response.redemption_code.id, code: response.code };
    },

    async getRedemptionCode(codeId) {
      try {
        return mapCode(await codes.get({ code_id: codeId }));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async findRedemptionCodes(meta) {
      const result = await codes.list({ meta_contains: meta, include_count: false, limit: FIND_LIMIT });
      return result.items.map(mapCode);
    },

    async updateRedemptionCodeMeta({ codeId, meta }) {
      await codes.update({ code_id: codeId }, { meta });
    },

    async addRedemptionCodeItem({ codeId, productKey, operationId }) {
      await codes.items.add(
        { code_id: codeId },
        { business_key: input.businessKey, product_key: productKey, item_kind: "one_time" },
        { idempotencyKey: operationId },
      );
    },

    async activateRedemptionCode(codeId) {
      await codes.update({ code_id: codeId }, { status: "active" });
    },

    async revokeRedemptionCode({ codeId, reason, reasonCode }) {
      await codes.revoke({ code_id: codeId }, { reason: reason.slice(0, 1024), ...(reasonCode ? { reason_code: reasonCode } : {}) });
    },

    async listGiftRedemptions({ from, to, page }) {
      const result = await codes.records.list({
        business_key: input.businessKey, item_kind: "one_time", created_at_from: from, created_at_to: to,
        page, limit: 100, include_count: false,
      });
      return { items: result.items.map(mapRecord), hasMore: result.pagination.has_more };
    },

    async getCodeRedemption(codeId) {
      const result = await codes.records.list({ code_id: codeId, include_count: false, limit: 1 });
      const record = result.items[0];
      return record ? mapRecord(record) : null;
    },

    async findOrderRedemption({ userId, orderId }) {
      const result = await codes.records.list({
        external_user_id: userId,
        business_key: input.businessKey,
        order_id: orderId,
        include_count: false,
        limit: 1,
      });
      const record = result.items[0];
      return record ? mapRecord(record) : null;
    },
  };
}
