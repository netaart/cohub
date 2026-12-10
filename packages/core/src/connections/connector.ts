import type { ConnectorActionEffect, ConnectorId } from "@cohub/protocol";
import type * as z from "zod";

export type ConnectorContext = {
  accessToken: string;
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

export type ConnectorOAuth = {
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  scopes: {
    required: readonly string[];
    default: readonly string[];
    supported: readonly string[];
  };
  pkce: boolean;
  authorizeParams?: Record<string, string>;
};

export type ConnectorDefinition = {
  id: ConnectorId;
  name: string;
  oauth: ConnectorOAuth;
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

const retryAfter = (response: Response, body: unknown) => {
  const fromBody = (body as { retry_after?: unknown } | null)?.retry_after;
  const value = typeof fromBody === "number" ? fromBody : Number(response.headers.get("retry-after"));
  return Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
};

export async function requestJson<T>(context: ConnectorContext, url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await context.fetch(url, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${context.accessToken}`,
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: context.signal,
  });
  const text = await response.text();
  const body = text ? safeJson(text) : null;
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
