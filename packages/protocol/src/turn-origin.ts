import { isUuidLike } from "./identifiers.js";
import { normalizeRequestSource, stripControlChars, type RequestSource } from "./provenance.js";

export const SESSION_TURN_ORIGIN_KINDS = ["prompt", "scheduled_prompt", "background_task", "hook", "reply"] as const;

export type SessionTurnOriginKind = typeof SESSION_TURN_ORIGIN_KINDS[number];

/** The immediate caller, not the target Session or a previous Turn in that Session. */
export type SessionTurnOrigin = {
  kind: SessionTurnOriginKind;
  spaceId: string;
  sessionId: string;
  turnId: string;
  toolCallId?: string;
  /** Verified OAuth `client_id` the caller Turn belonged to when this Turn was triggered. */
  oauthClientId?: string;
  /** Delegation nesting; a reply returns to its caller's depth. Omitted for legacy records. */
  depth?: number;
};

const OAUTH_CLIENT_ID_MAX_LENGTH = 128;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

const asOAuthClientId = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const cleaned = stripControlChars(value).trim();
  return cleaned.length > 0 && cleaned.length <= OAUTH_CLIENT_ID_MAX_LENGTH ? cleaned : undefined;
};

export const normalizeSessionTurnOrigin = (value: unknown): SessionTurnOrigin | null => {
  const input = record(value);
  if (!input || !(SESSION_TURN_ORIGIN_KINDS as readonly string[]).includes(String(input.kind))) return null;
  const source = normalizeRequestSource(input);
  if (!source?.spaceId || !source.sessionId || !source.turnId) return null;
  const oauthClientId = asOAuthClientId(input.oauthClientId);
  return {
    kind: input.kind as SessionTurnOriginKind,
    spaceId: source.spaceId,
    sessionId: source.sessionId,
    turnId: source.turnId,
    ...(source.toolCallId ? { toolCallId: source.toolCallId } : {}),
    ...(oauthClientId ? { oauthClientId } : {}),
    ...(typeof input.depth === "number" && Number.isSafeInteger(input.depth) && input.depth >= 0 ? { depth: input.depth } : {}),
  };
};

/** Reads durable provenance; legacy background tasks only knew their caller's Session/Turn. */
export const readSessionTurnOrigin = (meta: unknown, spaceId?: string): SessionTurnOrigin | null => {
  const input = record(meta);
  const origin = normalizeSessionTurnOrigin(input?.origin);
  if (origin) return origin;
  const context = record(input?.context);
  if (context?.kind !== "background_bash_task" || !isUuidLike(spaceId)) return null;
  const legacy = record(context.origin);
  return normalizeSessionTurnOrigin({ ...legacy, oauthClientId: undefined, spaceId, kind: "background_task" });
};

/** Direct caller's verified `meta.oauthClientId`, or the `oauthClientId` inherited through `meta.origin`. */
export const readTurnOAuthClientId = (meta: unknown): string | null => {
  const input = record(meta);
  return asOAuthClientId(input?.oauthClientId) ?? normalizeSessionTurnOrigin(input?.origin)?.oauthClientId ?? null;
};

/** Turn-finalized hooks have an explicit event Turn; other events must not invent one. */
export const turnEventRequestSource = (event: {
  type: string;
  spaceId: string;
  sessionId?: string | null;
  payload: unknown;
}): RequestSource | null => {
  if (event.type !== "session.turn.finalized") return null;
  const turn = record(record(event.payload)?.turn);
  const source = normalizeRequestSource({ spaceId: event.spaceId, sessionId: event.sessionId, turnId: turn?.id });
  return source?.turnId ? source : null;
};
