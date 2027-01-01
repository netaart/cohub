import { billingOrderIdFromSource, type BillingBalanceActivity } from "@cohub/billing";
import { giftSourceId } from "@cohub/core/gifts";
import { createLogger } from "@cohub/infra/logging";
import { gifts } from "./gifts.js";
import { fallbackPublicUserProfile, getProfilesByUuids } from "./user-profiles.js";

const logger = createLogger({ serviceName: "cohub-api" });

export async function labelGiftActivities<T extends BillingBalanceActivity>(userId: string, items: T[]): Promise<T[]> {
  const orders = items.map((item) => item.kind === "grant" && item.sourceType === "order" ? billingOrderIdFromSource(item.sourceId) : null);
  const orderIds = [...new Set(orders.filter((id) => id !== null))];
  if (!orderIds.length) return items;
  const found = await gifts.receivedByOrder(userId, orderIds).catch((error) => {
    logger.warn("Gift ledger lookup failed", { userId, error });
    return null;
  });
  if (!found?.size) return items;
  const profiles = await getProfilesByUuids([...new Set([...found.values()].map((gift) => gift.issuerId))]).catch((error) => {
    logger.warn("Gift ledger profile lookup failed", { userId, error });
    return new Map<string, never>();
  });
  return items.map((item, index) => {
    const orderId = orders[index];
    const gift = orderId ? found.get(orderId) : undefined;
    if (!gift) return item;
    const sender = profiles.get(gift.issuerId) ?? fallbackPublicUserProfile(gift.issuerId);
    return { ...item, sourceType: "gift", sourceId: giftSourceId(gift.id), description: sender.username ? `@${sender.username}` : sender.displayName };
  });
}
