import type { ConnectorActionEffect, ConnectorId } from "@cohub/protocol";
import type * as z from "zod";

export type ConnectorFields = Record<string, string>;

export type ConnectorContext = {
  accessToken: string;
  settings: ConnectorFields;
  fetch: typeof fetch;
  signal: AbortSignal;
};

export type ConnectorActionDefinition<Input extends z.ZodType = z.ZodType> = {
  description: string;
  effect: ConnectorActionEffect;
  scopes: readonly string[];
  input: Input;
  run(context: ConnectorContext, input: z.output<Input>): Promise<unknown>;
};

export type ConnectedAccount = {
  accountId: string;
  label: string;
  avatarUrl: string | null;
};

export type OAuthClientCredentials = {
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
  tokenRequest: "basic-form" | "json";
  pkce: boolean;
  authorizeParams?: Record<string, string>;
};

export type IssuedToken = {
  accessToken: string;
  expiresAt: number | null;
};

export type CredentialsConnectorAuth = {
  type: "credentials";
  issue(context: { fields: ConnectorFields; fetch: typeof fetch; signal: AbortSignal }): Promise<IssuedToken>;
};

export type ConnectorDefinition = {
  id: ConnectorId;
  name: string;
  fields: readonly ConnectorFieldDefinition[];
  auth: OAuthConnectorAuth | CredentialsConnectorAuth;
  scopes: {
    required: readonly string[];
    default: readonly string[];
    supported: readonly string[];
  };
  exclusive: boolean;
  identify(context: ConnectorContext): Promise<ConnectedAccount>;
  actions: Record<string, ConnectorActionDefinition>;
};

export const defineAction = <Input extends z.ZodType>(action: ConnectorActionDefinition<Input>) =>
  action as unknown as ConnectorActionDefinition;

export class ServiceResponseError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown,
    readonly retryAfterSec?: number,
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
} = {}): Promise<JsonResponse> {
  const response = await context.fetch(url, {
    method: init.method ?? "GET",
    headers: {
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: context.signal,
  });
  const text = await response.text();
  return { response, body: text ? safeJson(text) : null };
}

export async function requestJson<T>(context: ConnectorContext, url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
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
