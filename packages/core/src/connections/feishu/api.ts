import { CredentialsRejectedError, fetchJson, ServiceResponseError, type ConnectorContext, type ConnectorFieldDefinition, type ConnectorFields, type IssuedToken } from "../connector.js";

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

const HINTS: Record<number, string> = {
  230027: "The chat may be external, where Feishu limits its API, or the app may lack a permission",
  230049: "It may still go through: check the chat before sending it again",
};
const UPSTREAM_MESSAGE_MAX = 500;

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
  throw feishuFailure(response, envelope);
}

export function feishuFailure({ status: httpStatus, headers }: Response, body: unknown): ServiceResponseError {
  const envelope = body as Partial<FeishuEnvelope> | null;
  if (!envelope || typeof envelope.code !== "number") return new ServiceResponseError(httpStatus >= 400 ? httpStatus : 502, `Unexpected response (HTTP ${httpStatus})`, body);
  const { code } = envelope;
  const message = String(envelope.msg || "request failed").slice(0, UPSTREAM_MESSAGE_MAX);
  const logId = (envelope.error as { log_id?: unknown } | undefined)?.log_id;
  return new ServiceResponseError(statusOf(httpStatus, code), `${message} (code ${code})${HINTS[code] ? `. ${HINTS[code]}` : ""}`, body, undefined, {
    rejected: httpStatus >= 400 && httpStatus < 500,
    upstream: { code, message, logId: typeof logId === "string" ? logId : headers.get("x-tt-logid") },
  });
}

/** Feishu answers a failed download as JSON without a file name; a .json attachment carries one. */
export async function feishuFile(context: ConnectorContext, path: string, query: Record<string, string> = {}): Promise<Response> {
  const url = new URL(`${feishuHosts(context.settings).open}${path}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await context.fetch(url.toString(), { headers: { Authorization: `Bearer ${context.accessToken}` }, signal: context.signal });
  const failed = !response.ok || (response.headers.get("content-type")?.includes("application/json") && !response.headers.get("content-disposition"));
  if (failed) throw feishuFailure(response, await response.json().catch(() => null));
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

type AppContext = { fields: ConnectorFields; fetch: typeof fetch; signal: AbortSignal };

export async function issueTenantToken({ fields, fetch, signal }: AppContext): Promise<IssuedToken> {
  try {
    const envelope = await feishuCall({ settings: fields, fetch, signal }, "/auth/v3/tenant_access_token/internal", {
      method: "POST",
      body: { app_id: fields.appId, app_secret: fields.appSecret },
    });
    const token = envelope.tenant_access_token;
    if (typeof token !== "string" || !token) throw new ServiceResponseError(502, "No tenant_access_token in the response", envelope);
    return { accessToken: token, expiresAt: typeof envelope.expire === "number" ? Date.now() + envelope.expire * 1000 : null };
  } catch (error) {
    const code = error instanceof ServiceResponseError ? (error.body as { code?: unknown } | null)?.code : undefined;
    if (typeof code === "number" && FEISHU_APP_REJECTED.has(code)) throw new CredentialsRejectedError((error as Error).message);
    throw error;
  }
}

export const APP_SCOPES_SCOPE = "application:application:self_manage";

/** Without APP_SCOPES_SCOPE, falls back to the app's scope list, which does not tell identities apart. */
export async function appScopes(context: AppContext & { accessToken?: string }, identity: "user" | "tenant"): Promise<string[]> {
  const accessToken = context.accessToken ?? (await issueTenantToken(context)).accessToken;
  const call = { settings: context.fields, fetch: context.fetch, signal: context.signal, accessToken };
  const data = await feishuData(call, `/application/v6/applications/${encodeURIComponent(context.fields.appId ?? "")}`, { query: { lang: "en_us" } }).catch(() => null);
  const detailed = (data?.app as { scopes?: Array<{ scope?: unknown; token_types?: unknown }> } | undefined)?.scopes;
  if (Array.isArray(detailed) && detailed.some((item) => Array.isArray(item.token_types))) {
    return detailed
      .filter((item) => typeof item.scope === "string" && Array.isArray(item.token_types) && item.token_types.includes(identity))
      .map((item) => item.scope as string);
  }
  const listed = (await feishuData(call, "/application/v6/scopes")).scopes as Array<{ scope_name?: unknown; grant_status?: unknown }> | undefined;
  if (!Array.isArray(listed)) throw new ServiceResponseError(502, "The app's scopes came back in an unknown shape", listed);
  return listed
    .filter((item) => typeof item.scope_name === "string" && (identity === "user" || item.grant_status === 1))
    .map((item) => item.scope_name as string);
}
