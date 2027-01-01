import { regexes } from "zod/v4/core";

const uuid = regexes.uuid();

export function billingOrderIdFromSource(sourceId: string | null): string | null {
  if (!sourceId) return null;
  const [orderId, benefitId, extra] = sourceId.split(":", 3);
  if (!orderId || !uuid.test(orderId) || extra !== undefined) return null;
  if (benefitId !== undefined && !uuid.test(benefitId)) return null;
  return orderId.toLowerCase();
}
