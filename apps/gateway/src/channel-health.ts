import { randomUUID } from "node:crypto";
import {
  gatewayListenerChannelsKey,
  gatewayListenerHealthKey as healthKey,
  gatewayListenerHealthLogKey,
  type ChannelHealthReasonCode,
  type ChannelRuntimeState,
  type GatewayListenerChannel,
  parseListenerHealth,
} from "@cohub/protocol/gateway";
import { REALTIME_OUTBOUND_CHANNEL, getRealtimeSpaceRoom, getRealtimeUserRoom } from "@cohub/protocol/realtime";
import { createLogger } from "@cohub/infra/logging";
import { redisCommandClient } from "./redis.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const HEALTH_TTL_SECONDS = 60 * 60 * 24 * 30;
const HEALTH_LOG_MAX = 100;
const DETAIL_MAX_CHARS = 500;
const MESSAGE_MAX_CHARS = 160;

export type ChannelHealthPatch = {
  state?: ChannelRuntimeState;
  reasonCode?: ChannelHealthReasonCode | null;
  message?: string | null;
  detail?: string | null;
  lastReadyAt?: number | string | null;
  lastErrorAt?: number | string | null;
  lastInboundAt?: number | string | null;
  lastOutboundAt?: number | string | null;
  nodeId?: string | null;
  ownerId?: string | null;
  meta?: Record<string, string | number | boolean | null | undefined> | null;
};

const truncate = (value: string, max: number) => {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
};

const redactSecrets = (value: string) =>
  value
    .replace(/(token|secret|password|authorization|app[_-]?secret|client[_-]?secret)\s*[:=]\s*["']?[^"',\s}]+/gi, "$1=[redacted]")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, (match) => (match.length > 40 ? "[redacted]" : match));

const toIso = (value: number | string | null | undefined): string | null => {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string") {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && /^\d+$/.test(value.trim())) {
      return new Date(asNumber).toISOString();
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return null;
};

const sanitizeDetail = (value: string | null | undefined) => {
  if (value == null) return null;
  const cleaned = redactSecrets(String(value));
  if (!cleaned.trim()) return null;
  return truncate(cleaned, DETAIL_MAX_CHARS);
};

const sanitizeMessage = (value: string | null | undefined) => {
  if (value == null) return null;
  const cleaned = redactSecrets(String(value)).replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return truncate(cleaned, MESSAGE_MAX_CHARS);
};

export function classifyChannelError(raw: unknown): {
  reasonCode: ChannelHealthReasonCode;
  message: string;
  detail: string;
} {
  const detail = raw instanceof Error ? raw.message : String(raw ?? "unknown error");
  const text = detail.toLowerCase();

  if (
    text.includes("invalid appid") ||
    text.includes("invalid app id") ||
    text.includes("invalid token") ||
    text.includes("incorrect login details") ||
    text.includes("invalid credentials") ||
    text.includes("tokeninvalid") ||
    (text.includes("app_id") && text.includes("invalid"))
  ) {
    return {
      reasonCode: "invalid_credentials",
      message: "Credentials are invalid",
      detail,
    };
  }

  if (text.includes("disallowed intent") || /\b4014\b/.test(text)) {
    return {
      reasonCode: "permission",
      message: "Missing permissions",
      detail,
    };
  }

  if (
    text.includes("频率限制") ||
    text.includes("rate limit") ||
    text.includes("too many requests") ||
    text.includes("session start limit") ||
    /\b429\b/.test(text)
  ) {
    return {
      reasonCode: "rate_limit",
      message: "Rate limited",
      detail,
    };
  }

  if (
    text.includes("unauthorized") ||
    text.includes("401") ||
    text.includes("403") ||
    (text.includes("auth") && (text.includes("fail") || text.includes("denied"))) ||
    text.includes("token expired") ||
    text.includes("session expired") ||
    text.includes("errcode=-14") ||
    text.includes("ret=-14")
  ) {
    return {
      reasonCode: "auth_failed",
      message: "Authentication failed",
      detail,
    };
  }

  if (
    text.includes("missing permission") ||
    text.includes("missing access") ||
    text.includes("missing intents") ||
    text.includes("forbidden")
  ) {
    return {
      reasonCode: "permission",
      message: "Missing permissions",
      detail,
    };
  }

  if (
    text.includes("econn") ||
    text.includes("etimedout") ||
    text.includes("enotfound") ||
    text.includes("socket hang up") ||
    text.includes("network") ||
    text.includes("disconnect") ||
    text.includes("websocket")
  ) {
    return {
      reasonCode: "network",
      message: "Connection interrupted",
      detail,
    };
  }

  return {
    reasonCode: "unknown",
    message: "Channel error",
    detail,
  };
}

const FEISHU_SCOPE_LINK = /https:\/\/open\.(feishu\.cn|larksuite\.com)\/app\/(cli_[A-Za-z0-9]+)\/auth\?q=([^&\s"'\]]+)[^\s"'\]]*?token_type=(tenant|user)/;

export function permissionLinkOf(detail: string): string | null {
  const match = FEISHU_SCOPE_LINK.exec(detail);
  if (!match) return null;
  const [, host, appId, scopes, tokenType] = match;
  const scope = decodeURIComponent(scopes ?? "").split(",")[0];
  return scope ? `https://open.${host}/app/${appId}/auth?q=${encodeURIComponent(scope)}&op_from=openapi&token_type=${tokenType}` : null;
}

/** The service says these credentials are wrong, as opposed to failing for now. */
export const refusesCredentials = (raw: unknown) => classifyChannelError(raw).reasonCode === "invalid_credentials";

function flattenMeta(meta: ChannelHealthPatch["meta"]): Record<string, string> {
  if (!meta) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value == null) continue;
    const text = String(value).trim();
    if (!text) continue;
    out[key] = key === "fixUrl" ? text : truncate(text, 120);
  }
  return out;
}

function parseMeta(raw: string | null | undefined): Record<string, string> {
  try {
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function publish(event: Record<string, unknown>) {
  return redisCommandClient.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify({ id: randomUUID(), timestamp: Date.now(), ...event }));
}

async function announceHealth(connectionId: string, ownerId: string | null) {
  const [raw, channels] = await Promise.all([
    redisCommandClient.hgetall(healthKey(connectionId)),
    redisCommandClient.get(gatewayListenerChannelsKey(connectionId)),
  ]);
  const health = parseListenerHealth(raw);
  const spaceIds = new Set((channels ? JSON.parse(channels) as GatewayListenerChannel[] : []).map((channel) => channel.spaceId));
  await Promise.all([
    ownerId && health
      ? publish({ domain: "connections", type: "connections.health.changed", rooms: [getRealtimeUserRoom(ownerId)], payload: { connectionId, health } })
      : null,
    ...[...spaceIds].map((spaceId) => publish({ domain: "space", type: "space.channels.changed", spaceId, rooms: [getRealtimeSpaceRoom(spaceId)], payload: {} })),
  ]);
}

export async function setChannelHealth(channelId: string, patch: ChannelHealthPatch): Promise<void> {
  if (!channelId.trim()) return;
  const key = healthKey(channelId);
  const now = new Date().toISOString();
  const entries: string[] = ["updatedAt", now];

  if (patch.state !== undefined) entries.push("state", patch.state);
  if (patch.reasonCode !== undefined) entries.push("reasonCode", patch.reasonCode ?? "");
  if (patch.message !== undefined) entries.push("message", sanitizeMessage(patch.message) ?? "");
  if (patch.detail !== undefined) entries.push("detail", sanitizeDetail(patch.detail) ?? "");
  if (patch.nodeId !== undefined) entries.push("nodeId", patch.nodeId ?? "");
  if (patch.ownerId) entries.push("ownerId", patch.ownerId);

  for (const field of ["lastReadyAt", "lastErrorAt", "lastInboundAt", "lastOutboundAt"] as const) {
    if (patch[field] !== undefined) {
      entries.push(field, toIso(patch[field]) ?? "");
    }
  }

  const tracked = patch.state !== undefined || patch.lastInboundAt != null;
  const [priorState, priorOwner, priorInbound] = tracked ? await redisCommandClient.hmget(key, "state", "ownerId", "lastInboundAt") : [];

  const multi = redisCommandClient.multi().hset(key, ...entries);

  if (patch.meta === null) {
    multi.hdel(key, "meta");
  } else {
    const meta = flattenMeta(patch.meta);
    if (Object.keys(meta).length > 0) {
      multi.hset(key, "meta", JSON.stringify(meta));
    }
  }

  const changed = patch.state !== undefined && patch.state !== priorState;
  if (changed) {
    const logKey = gatewayListenerHealthLogKey(channelId);
    multi.xadd(logKey, "MAXLEN", "~", HEALTH_LOG_MAX, "*",
      "state", patch.state as string,
      "reasonCode", patch.reasonCode ?? "",
      "message", sanitizeMessage(patch.message) ?? "",
      "at", now);
    multi.expire(logKey, HEALTH_TTL_SECONDS);
  }

  await multi.expire(key, HEALTH_TTL_SECONDS).exec();

  if (changed || (patch.lastInboundAt != null && !priorInbound)) {
    await announceHealth(channelId, patch.ownerId ?? priorOwner ?? null)
      .catch((error) => logger.warn("[ChannelHealth] failed to announce a change", { connectionId: channelId, error }));
  }
}

export async function markChannelConnecting(channelId: string, nodeId?: string | null, ownerId?: string) {
  await setChannelHealth(channelId, {
    state: "connecting",
    reasonCode: null,
    message: null,
    detail: null,
    nodeId: nodeId ?? null,
    ownerId,
    meta: null,
  });
}

export async function markChannelReady(
  channelId: string,
  options: { nodeId?: string | null; meta?: ChannelHealthPatch["meta"] } = {},
) {
  const now = Date.now();
  await setChannelHealth(channelId, {
    state: "ready",
    reasonCode: null,
    message: null,
    detail: null,
    lastReadyAt: now,
    nodeId: options.nodeId ?? null,
    meta: options.meta,
  });
}

export async function markChannelDegraded(
  channelId: string,
  raw: unknown,
  options: { nodeId?: string | null; outbound?: boolean } = {},
) {
  const classified = classifyChannelError(raw);
  const fixUrl = permissionLinkOf(classified.detail);
  const outbound = options.outbound && !(await degradedByListener(channelId));
  await setChannelHealth(channelId, {
    state: "degraded",
    reasonCode: fixUrl ? "permission" : classified.reasonCode,
    message: fixUrl ? "Missing permissions" : classified.message,
    detail: classified.detail,
    lastErrorAt: Date.now(),
    nodeId: options.nodeId ?? null,
    meta: fixUrl || outbound ? { fixUrl, outbound } : null,
  });
}

export async function markChannelError(
  channelId: string,
  raw: unknown,
  options: {
    nodeId?: string | null;
    reasonCode?: ChannelHealthReasonCode;
    message?: string;
  } = {},
) {
  const classified = classifyChannelError(raw);
  const fixUrl = permissionLinkOf(classified.detail);
  await setChannelHealth(channelId, {
    state: "error",
    reasonCode: options.reasonCode ?? (fixUrl ? "permission" : classified.reasonCode),
    message: options.message ?? (fixUrl ? "Missing permissions" : classified.message),
    detail: classified.detail,
    lastErrorAt: Date.now(),
    nodeId: options.nodeId ?? null,
    meta: fixUrl ? { fixUrl } : null,
  });
}

export async function markChannelStopped(channelId: string) {
  await setChannelHealth(channelId, {
    state: "stopped",
    reasonCode: null,
    message: null,
    detail: null,
    nodeId: null,
    meta: null,
  });
}

export async function touchChannelInbound(channelId: string) {
  await setChannelHealth(channelId, { lastInboundAt: Date.now() });
}

async function degradedByListener(channelId: string) {
  const [state, meta] = await redisCommandClient.hmget(healthKey(channelId), "state", "meta");
  return state === "degraded" && parseMeta(meta).outbound !== "true";
}

export async function touchChannelOutbound(channelId: string) {
  const [state, meta] = await redisCommandClient.hmget(healthKey(channelId), "state", "meta");
  const recovered = state === "degraded" && parseMeta(meta).outbound === "true" ? { state: "ready" as const, reasonCode: null, message: null, detail: null, lastReadyAt: Date.now(), meta: null } : {};
  await setChannelHealth(channelId, { lastOutboundAt: Date.now(), ...recovered });
}

/** Bound helpers for a single channel — preferred entry for new providers. */
export function channelHealthReporter(channelId: string) {
  return {
    ready: (options: { nodeId?: string | null; meta?: ChannelHealthPatch["meta"] } = {}) =>
      markChannelReady(channelId, options),
    error: (
      raw: unknown,
      options: {
        nodeId?: string | null;
        reasonCode?: ChannelHealthReasonCode;
        message?: string;
      } = {},
    ) => markChannelError(channelId, raw, options),
    degraded: (raw: unknown, options: { nodeId?: string | null } = {}) =>
      markChannelDegraded(channelId, raw, options),
    inbound: () => touchChannelInbound(channelId),
    outbound: () => touchChannelOutbound(channelId),
  };
}
