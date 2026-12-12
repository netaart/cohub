import { fetchJson, ServiceResponseError, type ConnectorContext, type ConnectorFieldDefinition, type ConnectorFields } from "../connector.js";

export const FEISHU_BRANDS = {
  feishu: { open: "https://open.feishu.cn/open-apis", accounts: "https://accounts.feishu.cn/open-apis" },
  lark: { open: "https://open.larksuite.com/open-apis", accounts: "https://accounts.larksuite.com/open-apis" },
} as const;

export type FeishuBrand = keyof typeof FEISHU_BRANDS;

export const feishuHosts = (settings: ConnectorFields) => FEISHU_BRANDS[settings.brand === "lark" ? "lark" : "feishu"];

export const FEISHU_APP_FIELDS: readonly ConnectorFieldDefinition[] = [
  { key: "brand", secret: false, options: ["feishu", "lark"] },
  { key: "appId", secret: false, pattern: /^cli_[A-Za-z0-9]{4,60}$/, placeholder: "cli_a1b2c3d4e5f6" },
  { key: "appSecret", secret: true, pattern: /^[A-Za-z0-9]{8,128}$/ },
];

const TOKEN_INVALID = new Set([20005, 20006, 99991661, 99991663, 99991664, 99991665, 99991668, 99991671, 99991677]);
const PERMISSION_MISSING = new Set([10023, 11223, 11229, 11241, 99991672, 99991676, 99991679]);
const RATE_LIMITED = new Set([11232, 11233, 11247, 230020, 230047, 1061045, 99991400, 1000004, 1000005]);
export const FEISHU_APP_REJECTED = new Set([4001, 10005, 10012, 10013, 10014, 10015, 20002, 20013, 20014, 99991543]);

export type FeishuEnvelope = { code: number; msg?: string; data?: Record<string, unknown> } & Record<string, unknown>;

function statusOf(httpStatus: number, code: number): number {
  if (TOKEN_INVALID.has(code)) return 401;
  if (PERMISSION_MISSING.has(code)) return 403;
  if (RATE_LIMITED.has(code) || httpStatus === 429) return 429;
  if (httpStatus >= 400) return httpStatus;
  return 400;
}

/** Most failures come back as HTTP 200 with a non-zero `code`. */
export async function feishuCall(
  context: Pick<ConnectorContext, "fetch" | "signal" | "settings"> & { accessToken?: string },
  path: string,
  init: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: unknown } = {},
): Promise<FeishuEnvelope> {
  const url = new URL(`${feishuHosts(context.settings).open}${path}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const { response, body } = await fetchJson(context, url.toString(), { method: init.method, body: init.body, token: context.accessToken });
  const envelope = body as FeishuEnvelope | null;
  if (!envelope || typeof envelope !== "object" || typeof envelope.code !== "number") {
    throw new ServiceResponseError(response.ok ? 502 : response.status, `Unexpected response (HTTP ${response.status})`, body);
  }
  if (response.ok && envelope.code === 0) return envelope;
  throw feishuFailure(response.status, envelope);
}

export function feishuFailure(httpStatus: number, body: unknown): ServiceResponseError {
  const envelope = body as Partial<FeishuEnvelope> | null;
  if (!envelope || typeof envelope.code !== "number") return new ServiceResponseError(httpStatus >= 400 ? httpStatus : 502, `Unexpected response (HTTP ${httpStatus})`, body);
  return new ServiceResponseError(statusOf(httpStatus, envelope.code), `${envelope.msg || "request failed"} (code ${envelope.code})`, body);
}

/** Feishu answers a failed download as JSON without a file name; a .json attachment carries one. */
export async function feishuFile(context: ConnectorContext, path: string, query: Record<string, string> = {}): Promise<Response> {
  const url = new URL(`${feishuHosts(context.settings).open}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await context.fetch(url.toString(), { headers: { Authorization: `Bearer ${context.accessToken}` }, signal: context.signal });
  const failed = !response.ok || (response.headers.get("content-type")?.includes("application/json") && !response.headers.get("content-disposition"));
  if (failed) throw feishuFailure(response.status, await response.json().catch(() => null));
  return response;
}

export async function feishuData(context: ConnectorContext, path: string, init?: Parameters<typeof feishuCall>[2]) {
  return (await feishuCall(context, path, init)).data ?? {};
}

export const pageOf = (data: Record<string, unknown>) => ({
  items: Array.isArray(data.items) ? data.items : [],
  hasMore: data.has_more === true,
  pageToken: typeof data.page_token === "string" && data.page_token ? data.page_token : null,
});
