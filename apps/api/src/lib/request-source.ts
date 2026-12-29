import {
  mergeRequestSourceIntoMeta,
  parseRequestSourceFromHeaders,
  REQUEST_SOURCE_VIA_MAX_LENGTH,
  resolveRequestSourceChannel,
  stripControlChars,
  type RequestSource,
} from "@cohub/protocol/provenance";
import type { Context, MiddlewareHandler } from "hono";
import { readRuntimeRecovery } from "@cohub/core/sessions";
import { getSessionRuntimeTurn } from "../runtime.js";
import { inheritedSource } from "./connection-authority.js";
import { getExecutionPrincipal, getPrincipal } from "./middleware.js";

export const getRequestSource = (c: Context): RequestSource | null =>
  (c.get("requestSource") as RequestSource | null | undefined) ?? parseRequestSourceFromHeaders((name) => c.req.header(name));

/** Verified OAuth `client_id` when the request was authenticated directly with a user access token. */
export const getRequestOAuthClientId = (c: Context): string | null => {
  const principal = getPrincipal(c);
  if (principal?.type !== "user") return null;
  const clientId = principal.user.clientId?.trim();
  return clientId ? clientId : null;
};

/**
 * A long-lived local harness (a terminal Pi, a shared Codex server) runs many Turns in one process,
 * so its tools can name their Session but not the Turn.
 */
export const resolveRequestSourceTurn: MiddlewareHandler = async (c, next) => {
  const source = parseRequestSourceFromHeaders((name) => c.req.header(name));
  const principal = c.get("principal") as { type: string; user?: { uuid: string } } | null | undefined;
  if (source?.spaceId && source.sessionId && !source.turnId && principal?.type === "user" && principal.user) {
    const turn = await getSessionRuntimeTurn(source.spaceId, source.sessionId).catch(() => null);
    const owner = turn ? readRuntimeRecovery(turn.meta)?.ownerUserId ?? turn.userUuid : null;
    if (turn && owner === principal.user.uuid) c.set("requestSource", { ...source, turnId: turn.id });
  }
  await next();
};

/** Inherited outside source > body.source > header via > fallback. */
export const resolveSessionSourceFromRequest = (
  c: Context,
  bodySource?: string | null,
  fallback = "public_api",
): string => {
  const inherited = inheritedSource(getExecutionPrincipal(c));
  if (inherited) return inherited;
  const explicit =
    typeof bodySource === "string" ? stripControlChars(bodySource).trim() : "";
  if (explicit) return explicit.slice(0, REQUEST_SOURCE_VIA_MAX_LENGTH);
  return resolveRequestSourceChannel(getRequestSource(c), fallback);
};

/** Stamp header identity and verified user OAuth client_id onto meta; drop unverified body provenance. */
export const applyRequestSourceToMeta = (
  c: Context,
  meta: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null => {
  const base = meta && typeof meta === "object" && !Array.isArray(meta) ? meta : null;
  const merged = mergeRequestSourceIntoMeta(base, getRequestSource(c));
  const oauthClientId = getRequestOAuthClientId(c);
  if (!oauthClientId) {
    if (!merged || !("oauthClientId" in merged)) return merged;
    const { oauthClientId: _drop, ...rest } = merged;
    return Object.keys(rest).length > 0 ? rest : null;
  }
  return { ...(merged ?? {}), oauthClientId };
};
