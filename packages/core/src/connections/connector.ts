import { type ConnectionRepositoryAccess, type ConnectionUpstreamError, type ConnectorAccessLevel, type ConnectorActionEffect, type ConnectorActionFile, type ConnectorId, scopesForAccess } from "@cohub/protocol";
import type * as z from "zod";

export type ConnectorFields = Record<string, string>;

export type ConnectorContext = {
  channelScope?: readonly string[] | null;
  excludedRepositories?: readonly string[];
  accessToken: string;
  settings: ConnectorFields;
  fetch: typeof fetch;
  signal: AbortSignal;
};

export type ConnectorUpload = {
  name: string;
  mediaType: string;
  bytes: Uint8Array;
};

export class ConnectorDownload {
  constructor(
    readonly name: string,
    readonly mediaType: string,
    readonly body: ReadableStream<Uint8Array> | Uint8Array,
    readonly size: number | null = null,
  ) {}
}

export type ConnectorActionDefinition<Input extends z.ZodType = z.ZodType> = {
  description: string;
  effect: ConnectorActionEffect;
  scopes: readonly string[];
  input: Input;
  file?: ConnectorActionFile;
  ownerOnly?: boolean;
  heardBy?: ConnectorId;
  run(context: ConnectorContext, input: z.output<Input>, file: ConnectorUpload | null): Promise<unknown>;
};

export type ConnectorEventDefinition = {
  description: string;
  scopes: readonly string[];
};

export type ConnectorCapabilityDefinition = {
  id: string;
  read: readonly string[] | null;
  write: readonly string[] | null;
};

export type ConnectorScopes = {
  required: readonly string[];
  default: readonly string[];
  supported: readonly string[];
};

export type ConnectedAccount = {
  accountId: string;
  label: string;
  avatarUrl: string | null;
  settings?: ConnectorFields;
};

export type ListedChat = {
  id: string;
  name: string | null;
  direct: boolean;
};

export type OAuthClientCredentials = {
  installationUrl?: string;
  clientId: string;
  clientSecret: string;
};

export type ConnectorFieldDefinition = {
  key: string;
  secret: boolean;
  options?: readonly string[];
  pattern?: RegExp;
  placeholder?: string;
};

export type OAuthEndpoints = {
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
};

export type OAuthConnectorAuth = {
  type: "oauth";
  endpoints(settings: ConnectorFields): OAuthEndpoints;
  client?(fields: ConnectorFields): OAuthClientCredentials;
  tokenRequest: "basic-form" | "form" | "json";
  grantScopes?(granted: string[], allowed: string[]): string[];
  requestScopes?(scopes: string[]): string[];
  pkce: boolean;
  /** Where the service's own mobile app returns a consent, such as Discord's Social SDK; the app hands the code over. */
  appRedirectUri?(clientId: string): string;
  authorizeParams?: Record<string, string>;
  scopeSeparator?: string;
};

export type IssuedToken = {
  accessToken: string;
  expiresAt: number | null;
};

export type CredentialsConnectorAuth = {
  type: "credentials";
  issue(context: { fields: ConnectorFields; fetch: typeof fetch; signal: AbortSignal }): Promise<IssuedToken>;
};

export type QrScan =
  | { state: "pending" | "scanned" | "code_required"; cursor?: string }
  | { state: "known" }
  | { state: "failed"; reason: string }
  | { state: "confirmed"; accessToken: string; settings: ConnectorFields };

/** The user signs in by scanning a code on the service's own page; `cursor` carries what the service returns between polls. */
export type QrConnectorAuth = {
  type: "qr";
  start(context: { known: string[]; fetch: typeof fetch }): Promise<{ code: string; url: string }>;
  poll(context: { code: string; cursor?: string; verifyCode?: string; fetch: typeof fetch }): Promise<QrScan>;
};

export type WebhookRequest = { body: Uint8Array; headers: Headers; now: number };

export type WebhookDelivery = {
  reply?: unknown;
  accounts: string[];
  id: string | null;
  payload: unknown;
};

export type ConnectorWebhook = {
  verify(request: WebhookRequest, secret: string): boolean;
  receive(request: WebhookRequest): WebhookDelivery | null;
};

export type ConnectorDefinition = {
  id: ConnectorId;
  name: string;
  fields: readonly ConnectorFieldDefinition[];
  auth: OAuthConnectorAuth | CredentialsConnectorAuth | QrConnectorAuth;
  scopes: ConnectorScopes;
  capabilities?: readonly ConnectorCapabilityDefinition[];
  enabledScopes?(context: { fields: ConnectorFields; fetch: typeof fetch; signal: AbortSignal; accessToken?: string }): Promise<string[]>;
  exclusive: boolean;
  app?(settings: ConnectorFields): string | null;
  identify(context: ConnectorContext): Promise<ConnectedAccount>;
  actions: Record<string, ConnectorActionDefinition>;
  events?: Record<string, ConnectorEventDefinition>;
  chats?(context: ConnectorContext): Promise<ListedChat[]>;
  repositoryAccess?(context: ConnectorContext): Promise<ConnectionRepositoryAccess | null>;
  webhook?: ConnectorWebhook;
};

export const defineAction = <Input extends z.ZodType>(action: ConnectorActionDefinition<Input>) =>
  action as unknown as ConnectorActionDefinition;

export function capabilityOf(
  id: string,
  actions: Record<string, ConnectorActionDefinition>,
  events: Record<string, ConnectorEventDefinition> = {},
): ConnectorCapabilityDefinition {
  const read = new Set<string>();
  const write = new Set<string>();
  for (const action of Object.values(actions)) for (const scope of action.scopes) (action.effect === "read" ? read : write).add(scope);
  for (const event of Object.values(events)) for (const scope of event.scopes) read.add(scope);
  const all = [...new Set([...read, ...write])];
  return { id, read: read.size > 0 ? [...read] : null, write: all.length > read.size ? all : null };
}

export function scopesOf(
  required: readonly string[],
  capabilities: readonly ConnectorCapabilityDefinition[],
  defaults: Record<string, ConnectorAccessLevel>,
): ConnectorScopes {
  const everything = Object.fromEntries(capabilities.map((capability) => [capability.id, "write" as const]));
  return {
    required,
    default: [...new Set([...required, ...scopesForAccess(capabilities, defaults)])],
    supported: [...new Set([...required, ...scopesForAccess(capabilities, everything)])],
  };
}

export const uploadBlob = (file: ConnectorUpload) => new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mediaType });

export function requireUpload(file: ConnectorUpload | null): ConnectorUpload {
  if (!file) throw new Error("This action needs a file");
  return file;
}

export function downloadOf(response: Response, fallbackName: string): ConnectorDownload {
  if (!response.body) throw new ServiceResponseError(502, "The service sent no file", null);
  const length = Number(response.headers.get("content-length"));
  return new ConnectorDownload(
    fileNameOf(response.headers.get("content-disposition")) ?? fallbackName,
    response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream",
    response.body,
    Number.isFinite(length) && length > 0 ? length : null,
  );
}

function fileNameOf(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim().replace(/^"|"$/g, ""));
    } catch {}
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1]?.trim() || null;
}

export class ServiceResponseError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown,
    readonly retryAfterSec?: number,
    readonly detail: { rejected?: boolean; upstream?: ConnectionUpstreamError } = {},
  ) {
    super(message);
    this.name = "ServiceResponseError";
  }
}

export class CredentialsRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialsRejectedError";
  }
}

const retryAfter = (response: Response, body: unknown) => {
  const fromBody = (body as { retry_after?: unknown } | null)?.retry_after;
  const value = typeof fromBody === "number" ? fromBody : Number(response.headers.get("retry-after"));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
};

export type JsonResponse = { response: Response; body: unknown };

export async function fetchJson(context: Pick<ConnectorContext, "fetch" | "signal">, url: string, init: {
  method?: string;
  body?: unknown;
  token?: string;
  scheme?: string;
  headers?: Record<string, string>;
} = {}): Promise<JsonResponse> {
  const form = init.body instanceof FormData;
  const response = await context.fetch(url, {
    method: init.method ?? "GET",
    headers: {
      ...(init.token ? { Authorization: `${init.scheme ?? "Bearer"} ${init.token}` } : {}),
      Accept: "application/json",
      ...(init.body === undefined || form ? {} : { "Content-Type": "application/json; charset=utf-8" }),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : form ? init.body as FormData : JSON.stringify(init.body),
    signal: context.signal,
  });
  const text = await response.text();
  return { response, body: text ? safeJson(text) : null };
}

export async function requestJson<T>(context: ConnectorContext, url: string, init: { method?: string; body?: unknown; scheme?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const { response, body } = await fetchJson(context, url, { ...init, token: context.accessToken });
  if (!response.ok) {
    const message = (body as { message?: unknown } | null)?.message;
    throw new ServiceResponseError(
      response.status,
      typeof message === "string" && message ? message : `HTTP ${response.status}`,
      body,
      retryAfter(response, body),
    );
  }
  return body as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
