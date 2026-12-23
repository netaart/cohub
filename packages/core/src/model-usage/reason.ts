import { normalizeUsageAttribution, type UsageAttribution, type UsageChargeModel, type UsageChargePricing } from "@cohub/protocol/model-usage";

export type UsageReasonTags = {
  actorUserId?: string | null;
  attribution?: UsageAttribution | null;
};

const REASON_MAX_LENGTH = 1024;
const TAG = /^(actor_user_id|attribution)=([^;]*); /;
const PRICING = / \[list=([\d.e-]+)(?:;x=([\d.e-]+))?(?:;quota=(\d+)\/(\d+))?\]$/;
const MODEL = /^(?:(?:LLM usage|Raw LLM completion|Decision call) ([^/\s]+)\/|Generation )(.+)$/;
const COUNTERPARTY = /^(?:Transfer to Space wallet|Returned from Space wallet|Gift to) "(.+)"$/s;

export type UsageReason = UsageReasonTags & {
  text: string | null;
  model: UsageChargeModel | null;
  pricing: UsageChargePricing | null;
  counterparty: string | null;
};

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

function encodeAttribution({ kind, id, versionId }: UsageAttribution) {
  return `${kind}:${encodeURIComponent(id)}${versionId ? `@${encodeURIComponent(versionId)}` : ""}`;
}

function decodeAttribution(value: string): UsageAttribution | null {
  const match = /^([a-z_]+):([^@]+)(?:@(.+))?$/.exec(value);
  if (!match) return null;
  return normalizeUsageAttribution({ kind: match[1], id: decode(match[2] ?? ""), versionId: match[3] ? decode(match[3]) : undefined });
}

/** Billing rejects longer reasons, so an attribution that does not fit is dropped to keep the charge. */
export function tagUsageReason(tags: UsageReasonTags, reason: string | null | undefined): string {
  const text = reason ?? "";
  const actor = tags.actorUserId ? `actor_user_id=${encodeURIComponent(tags.actorUserId)}; ` : "";
  const attribution = tags.attribution ? `attribution=${encodeAttribution(tags.attribution)}; ` : "";
  const fits = actor.length + attribution.length + text.length <= REASON_MAX_LENGTH;
  return `${actor}${fits ? attribution : ""}${text}`.slice(0, REASON_MAX_LENGTH);
}

/** Appends the pricing facts the balance ledger renders; list-price usage keeps its plain reason. */
export function pricedReason(
  reason: string,
  input: { officialUsd: number; discount: { multiplier: number }; quota?: { covered: number; requested: number } | null },
): string {
  const parts: string[] = [];
  if (input.discount.multiplier < 1) parts.push(`x=${input.discount.multiplier}`);
  if (input.quota && input.quota.covered > 0) parts.push(`quota=${input.quota.covered}/${input.quota.requested}`);
  if (parts.length === 0) return reason;
  return `${reason} [list=${Number(input.officialUsd.toFixed(8))};${parts.join(";")}]`;
}

function readPricing(text: string): UsageChargePricing | null {
  const match = PRICING.exec(text);
  if (!match) return null;
  const [covered, requested] = [Number(match[3]), Number(match[4])];
  return {
    listUsd: Number(match[1]),
    multiplier: match[2] === undefined ? null : Number(match[2]),
    quota: covered > 0 && requested > 0 ? { covered, requested } : null,
  };
}

export function readUsageReason(reason: string | null | undefined): UsageReason {
  const tags: UsageReasonTags = {};
  let rest = reason ?? "";
  for (let match = TAG.exec(rest); match; match = TAG.exec(rest)) {
    const value = match[2] ?? "";
    if (match[1] === "actor_user_id") tags.actorUserId = decode(value);
    else tags.attribution = decodeAttribution(value);
    rest = rest.slice(match[0].length);
  }
  const model = MODEL.exec(rest.replace(PRICING, ""));
  return {
    ...tags,
    text: reason == null ? null : rest,
    model: model?.[2] ? { provider: model[1] ?? null, id: model[2] } : null,
    pricing: readPricing(rest),
    counterparty: COUNTERPARTY.exec(rest)?.[1] ?? null,
  };
}
