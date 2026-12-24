import crypto from "node:crypto";
import { createLogger } from "@cohub/infra/logging";
import { OutboundDeliveryUnknownError } from "../base.js";
import {
  WECHAT_DEFAULT_BOT_AGENT,
  WECHAT_DEFAULT_BASE_URL,
  WeChatMessageItemType,
  WeChatMessageState,
  WeChatMessageType,
  type WeChatGetUploadUrlResponse,
  type WeChatGetUpdatesResponse,
  type WeChatMessageItem,
  type WeChatSendMessageRequest,
} from "./types.js";

const logger = createLogger({ serviceName: "cohub-gateway" });
const DEFAULT_LONG_POLL_TIMEOUT_MS = 35_000;
const DEFAULT_API_TIMEOUT_MS = 15_000;
const SESSION_EXPIRED_CODE = -14;
const WECHAT_ILINK_APP_ID = "bot";
const WECHAT_ILINK_APP_CLIENT_VERSION = "132099";

const ensureTrailingSlash = (value: string) => value.endsWith("/") ? value : `${value}/`;

const resolveWeChatBaseUrl = (value: string) => {
  try {
    const url = new URL(value || WECHAT_DEFAULT_BASE_URL);
    if (url.protocol === "https:" && (url.hostname === "ilinkai.weixin.qq.com" || url.hostname.endsWith(".weixin.qq.com"))) {
      return url.toString();
    }
  } catch {
    // fall through to default
  }
  return WECHAT_DEFAULT_BASE_URL;
};

const randomWechatUin = () => {
  const uint32 = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(uint32), "utf-8").toString("base64");
};

const sanitizeBotAgent = (value: string | undefined) => {
  const trimmed = value?.trim();
  if (!trimmed) return WECHAT_DEFAULT_BOT_AGENT;
  if (!/^[\x20-\x7e]{1,256}$/.test(trimmed)) return WECHAT_DEFAULT_BOT_AGENT;
  return trimmed;
};

const buildHeaders = (token?: string) => ({
  "Content-Type": "application/json",
  AuthorizationType: "ilink_bot_token",
  "X-WECHAT-UIN": randomWechatUin(),
  "iLink-App-Id": WECHAT_ILINK_APP_ID,
  "iLink-App-ClientVersion": WECHAT_ILINK_APP_CLIENT_VERSION,
  ...(token?.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
});

const withTimeoutSignal = (timeoutMs: number, externalSignal?: AbortSignal) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", onAbort);
    },
  };
};

type WeChatResult = { ret?: number; errcode?: number; errmsg?: string };
type WeChatBodyFailure = "empty_body" | "invalid_json" | "non_object" | "invalid_result_code";
type WeChatFailure = WeChatBodyFailure | "http_status" | "result_code";
type WeChatResponseInfo = WeChatResult & { status: number; contentType: string | null; bytes: number };

export class WeChatApiError extends Error {
  override name = "WeChatApiError";
  constructor(label: string, readonly reason: WeChatFailure, readonly response: WeChatResponseInfo) {
    const { ret, errcode, errmsg } = response;
    const result = Object.entries({ ret, errcode, errmsg }).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${value}`);
    super([`${label} failed: ${reason}`, `status=${response.status}`, ...result].join(" "));
  }

  get sessionExpired() {
    return this.response.ret === SESSION_EXPIRED_CODE || this.response.errcode === SESSION_EXPIRED_CODE;
  }
}

const UINT64_ID_FIELDS = new Set(["message_id", "msg_id", "svr_id"]);

export const parseWeChatJson = (text: string): unknown =>
  JSON.parse(text, (key, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && UINT64_ID_FIELDS.has(key) && context?.source ? context.source : value);

const isResultCode = (value: unknown) => value === undefined || Number.isInteger(value);

const readWeChatResult = (text: string): WeChatResult | WeChatBodyFailure => {
  if (!text.trim()) return "empty_body";
  let value: unknown;
  try {
    value = parseWeChatJson(text);
  } catch {
    return "invalid_json";
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return "non_object";
  const { ret, errcode } = value as WeChatResult;
  return isResultCode(ret) && isResultCode(errcode) ? value as WeChatResult : "invalid_result_code";
};

// Per openclaw-weixin, ret and errcode are optional; only non-zero values fail.
async function requestWeChatJson<T extends object = WeChatResult>(params: {
  baseUrl: string;
  endpoint: string;
  token?: string;
  body: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
  label: string;
}): Promise<T> {
  const { signal, cleanup } = withTimeoutSignal(params.timeoutMs, params.signal);
  try {
    const url = new URL(params.endpoint, ensureTrailingSlash(resolveWeChatBaseUrl(params.baseUrl)));
    const response = await fetch(url, {
      method: "POST",
      headers: buildHeaders(params.token),
      body: JSON.stringify(params.body),
      signal,
    });
    const text = await response.text();
    const result = readWeChatResult(text);
    const info = { status: response.status, contentType: response.headers.get("content-type"), bytes: Buffer.byteLength(text) };
    const errmsg = typeof result === "object" && typeof result.errmsg === "string" ? result.errmsg.slice(0, 300) : undefined;
    const fields = typeof result === "object" ? { ret: result.ret, errcode: result.errcode, errmsg } : {};
    if (!response.ok) throw new WeChatApiError(params.label, "http_status", { ...info, ...fields });
    if (typeof result === "string") throw new WeChatApiError(params.label, result, info);
    if ((result.ret ?? 0) !== 0 || (result.errcode ?? 0) !== 0) throw new WeChatApiError(params.label, "result_code", { ...info, ...fields });
    return result as T;
  } finally {
    cleanup();
  }
}

export async function getWeChatUpdates(params: {
  baseUrl: string;
  token: string;
  getUpdatesBuf: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  botAgent?: string;
}): Promise<WeChatGetUpdatesResponse> {
  try {
    return await requestWeChatJson<WeChatGetUpdatesResponse>({
      baseUrl: params.baseUrl,
      endpoint: "ilink/bot/getupdates",
      token: params.token,
      timeoutMs: params.timeoutMs ?? DEFAULT_LONG_POLL_TIMEOUT_MS,
      signal: params.signal,
      label: "wechat getUpdates",
      body: {
        get_updates_buf: params.getUpdatesBuf,
        base_info: { bot_agent: sanitizeBotAgent(params.botAgent) },
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      if (params.signal?.aborted) throw error;
      return { ret: 0, msgs: [], get_updates_buf: params.getUpdatesBuf };
    }
    throw error;
  }
}

const notifyWeChat = (action: "Start" | "Stop", params: { baseUrl: string; token: string; botAgent?: string }) =>
  requestWeChatJson({
    baseUrl: params.baseUrl,
    endpoint: `ilink/bot/msg/notify${action.toLowerCase()}`,
    token: params.token,
    timeoutMs: DEFAULT_API_TIMEOUT_MS,
    label: `wechat notify${action}`,
    body: { base_info: { bot_agent: sanitizeBotAgent(params.botAgent) } },
  });

export const notifyWeChatStart = (params: { baseUrl: string; token: string; botAgent?: string }) => notifyWeChat("Start", params);
export const notifyWeChatStop = (params: { baseUrl: string; token: string; botAgent?: string }) => notifyWeChat("Stop", params);

export async function getWeChatUploadUrl(params: {
  baseUrl: string;
  token: string;
  filekey: string;
  mediaType: number;
  toUserId: string;
  rawSize: number;
  rawFileMd5: string;
  fileSize: number;
  aesKeyHex: string;
  botAgent?: string;
  signal?: AbortSignal;
}) {
  return requestWeChatJson<WeChatGetUploadUrlResponse>({
    baseUrl: params.baseUrl,
    endpoint: "ilink/bot/getuploadurl",
    token: params.token,
    timeoutMs: DEFAULT_API_TIMEOUT_MS,
    label: "wechat getUploadUrl",
    signal: params.signal,
    body: {
      filekey: params.filekey,
      media_type: params.mediaType,
      to_user_id: params.toUserId,
      rawsize: params.rawSize,
      rawfilemd5: params.rawFileMd5,
      filesize: params.fileSize,
      no_need_thumb: true,
      aeskey: params.aesKeyHex,
      base_info: { bot_agent: sanitizeBotAgent(params.botAgent) },
    },
  });
}

type WeChatSendParams = {
  baseUrl: string;
  token: string;
  to: string;
  contextToken?: string | null;
  botAgent?: string;
  commandId?: string;
  signal?: AbortSignal;
};

export async function sendWeChatMessageItems(params: WeChatSendParams & { items: WeChatMessageItem[] }): Promise<{ externalMessageId: string }> {
  const clientId = crypto.randomUUID();
  const body: WeChatSendMessageRequest & { base_info: { bot_agent: string } } = {
    msg: {
      from_user_id: "",
      to_user_id: params.to,
      client_id: clientId,
      message_type: WeChatMessageType.BOT,
      message_state: WeChatMessageState.FINISH,
      item_list: params.items.length ? params.items : undefined,
      context_token: params.contextToken?.trim() || undefined,
    },
    base_info: { bot_agent: sanitizeBotAgent(params.botAgent) },
  };

  if (!body.msg.context_token) {
    logger.warn("[WeChat] Sending without context token", { commandId: params.commandId });
  }

  try {
    params.signal?.throwIfAborted();
    await requestWeChatJson({
      baseUrl: params.baseUrl,
      endpoint: "ilink/bot/sendmessage",
      token: params.token,
      timeoutMs: DEFAULT_API_TIMEOUT_MS,
      signal: params.signal,
      label: "wechat sendMessage",
      body,
    });
  } catch (error) {
    if (error instanceof WeChatApiError) {
      if (error.reason === "result_code") throw error;
      const { status, contentType, bytes } = error.response;
      logger.warn("[WeChat] Send outcome unknown", { commandId: params.commandId, reason: error.reason, status, contentType, bytes });
    }
    throw new OutboundDeliveryUnknownError(`WeChat send outcome unknown: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return { externalMessageId: clientId };
}

export async function sendWeChatTextMessage({ text, ...params }: WeChatSendParams & { text: string }) {
  return sendWeChatMessageItems({
    ...params,
    items: text.trim() ? [{ type: WeChatMessageItemType.TEXT, text_item: { text } }] : [],
  });
}
