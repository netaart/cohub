import { normalizeUsageAttribution, type UsageAttribution } from "@cohub/protocol/model-usage";

export type UsageReasonTags = {
  actorUserId?: string | null;
  attribution?: UsageAttribution | null;
};

const REASON_MAX_LENGTH = 1024;
const TAG = /^(actor_user_id|attribution)=([^;]*); /;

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

/** Attribution is dropped when it does not fit: billing rejects longer reasons, which would lose the charge. */
export function tagUsageReason(tags: UsageReasonTags, reason: string | null | undefined): string {
  const text = reason ?? "";
  const actor = tags.actorUserId ? `actor_user_id=${encodeURIComponent(tags.actorUserId)}; ` : "";
  const attribution = tags.attribution ? `attribution=${encodeAttribution(tags.attribution)}; ` : "";
  const fits = actor.length + attribution.length + text.length <= REASON_MAX_LENGTH;
  return `${actor}${fits ? attribution : ""}${text}`.slice(0, REASON_MAX_LENGTH);
}

export function readUsageReason(reason: string | null | undefined): UsageReasonTags & { text: string | null } {
  const tags: UsageReasonTags = {};
  let rest = reason ?? "";
  for (let match = TAG.exec(rest); match; match = TAG.exec(rest)) {
    const value = match[2] ?? "";
    if (match[1] === "actor_user_id") tags.actorUserId = decode(value);
    else tags.attribution = decodeAttribution(value);
    rest = rest.slice(match[0].length);
  }
  return { ...tags, text: reason == null ? null : rest };
}
