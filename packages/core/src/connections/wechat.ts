import { ServiceResponseError, type ConnectorDefinition, type QrScan } from "./connector.js";

const LOGIN_BASE_URL = "https://ilinkai.weixin.qq.com";
const BOT_TYPE = "3";
const APP_HEADERS = { "iLink-App-Id": "bot", "iLink-App-ClientVersion": "132099" };
const START_TIMEOUT_MS = 15_000;
const POLL_TIMEOUT_MS = 25_000;

type QrCode = { qrcode?: string; qrcode_img_content?: string };
type QrStatus = {
  status?: string;
  bot_token?: string;
  ilink_bot_id?: string;
  ilink_user_id?: string;
  baseurl?: string;
  redirect_host?: string;
};

/** Only WeChat's own hosts: the service names the host to keep talking to, and the token is sent there. */
export function wechatBaseUrl(value: string | undefined): string {
  try {
    const url = new URL(value?.trim() || LOGIN_BASE_URL);
    if (url.protocol === "https:" && (url.hostname === "ilinkai.weixin.qq.com" || url.hostname.endsWith(".weixin.qq.com"))) return url.origin;
  } catch {
  }
  return LOGIN_BASE_URL;
}

async function call<T>(fetcher: typeof fetch, url: URL, init: RequestInit, timeoutMs: number): Promise<T> {
  const response = await fetcher(url, { ...init, headers: { ...APP_HEADERS, ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  if (!response.ok) throw new ServiceResponseError(response.status, `HTTP ${response.status}`, text.slice(0, 200));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ServiceResponseError(502, "WeChat answered with something other than JSON", text.slice(0, 200));
  }
}

function scanOf(status: QrStatus): QrScan {
  switch (status.status) {
    case "scaned":
      return { state: "scanned" };
    case "scaned_but_redirect":
      return { state: "scanned", ...(status.redirect_host ? { cursor: wechatBaseUrl(`https://${status.redirect_host}`) } : {}) };
    case "need_verifycode":
      return { state: "code_required" };
    case "verify_code_blocked":
      return { state: "failed", reason: "code_blocked" };
    case "expired":
      return { state: "failed", reason: "expired" };
    case "binded_redirect":
      return { state: "known" };
    case "confirmed":
      if (!status.bot_token || !status.ilink_bot_id) return { state: "failed", reason: "incomplete" };
      return {
        state: "confirmed",
        accessToken: status.bot_token,
        settings: {
          accountId: status.ilink_bot_id,
          baseUrl: wechatBaseUrl(status.baseurl),
          ...(status.ilink_user_id ? { userId: status.ilink_user_id } : {}),
        },
      };
    default:
      return { state: "pending" };
  }
}

export const wechatConnector: ConnectorDefinition = {
  id: "wechat",
  name: "WeChat",
  fields: [],
  auth: {
    type: "qr",
    async start({ known, fetch }) {
      const url = new URL(`/ilink/bot/get_bot_qrcode?bot_type=${BOT_TYPE}`, LOGIN_BASE_URL);
      const qr = await call<QrCode>(fetch, url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local_token_list: known.slice(0, 10) }),
      }, START_TIMEOUT_MS);
      if (!qr.qrcode || !qr.qrcode_img_content) throw new ServiceResponseError(502, "WeChat did not return a QR code", qr);
      return { code: qr.qrcode, url: qr.qrcode_img_content };
    },
    async poll({ code, cursor, verifyCode, fetch }) {
      const url = new URL("/ilink/bot/get_qrcode_status", wechatBaseUrl(cursor));
      url.searchParams.set("qrcode", code);
      if (verifyCode) url.searchParams.set("verify_code", verifyCode);
      try {
        return scanOf(await call<QrStatus>(fetch, url, { method: "GET" }, POLL_TIMEOUT_MS));
      } catch (error) {
        // WeChat holds the request open until the scan moves on.
        if (error instanceof DOMException && error.name === "TimeoutError") return { state: "pending" };
        throw error;
      }
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const accountId = context.settings.accountId as string;
    return { accountId, label: accountId.replace(/@im\.bot$/, ""), avatarUrl: null };
  },
  actions: {},
  events: {
    message: { description: "A message someone sent the account.", scopes: [] },
  },
};
