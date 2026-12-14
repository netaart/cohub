import { CONNECTION_ERROR_CODES } from "@cohub/protocol";
import * as z from "zod";
import { type ConnectorContext, ServiceResponseError } from "../connector.js";
import { ConnectionError } from "../errors.js";

export const invalid = (message: string) => new ConnectionError(400, CONNECTION_ERROR_CODES.inputInvalid, message);
export const id = z.string().regex(/^[\w-]+$/);
export const page = { pageSize: z.int().min(1).max(100).default(25), pageToken: z.string().min(1).optional() };
export const scope = (name: string) => `https://www.googleapis.com/auth/${name}`;
export const resource = z.string().min(1).describe("Google file ID or Drive, Docs, Sheets or Slides URL");

export function fileId(ref: string) {
  if (id.safeParse(ref).success) return ref;
  if (URL.canParse(ref)) {
    const url = new URL(ref);
    if (url.protocol === "https:" && ["docs.google.com", "drive.google.com"].includes(url.hostname)) {
      const value = url.pathname.match(/\/(?:d|folders)\/([\w-]+)(?:\/|$)/)?.[1] ?? url.searchParams.get("id");
      if (value && id.safeParse(value).success) return value;
    }
  }
  throw invalid("Expected a Google file ID or URL");
}

type Query = Record<string, string | number | boolean | undefined>;
type Options = { query?: Query; body?: unknown; method?: string; headers?: Record<string, string> };

export async function request(ctx: ConnectorContext, path: string, options: Options = {}) {
  const service = /^(docs|sheets|gmail)\//.exec(path)?.[1] ?? "www";
  const endpoint = service === "docs" || service === "sheets" ? path.slice(service.length + 1) : path;
  const url = new URL(`https://${service}.googleapis.com/${endpoint}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const { body } = options;
  const response = await ctx.fetch(url.href, {
    signal: ctx.signal,
    method: options.method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      Authorization: `Bearer ${ctx.accessToken}`,
      ...(body === undefined || body instanceof Blob ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
    body: body instanceof Blob ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: { message?: string; errors?: { reason: string }[] } } | null;
    const limited = data?.error?.errors?.some(({ reason }) => /rateLimitExceeded/i.test(reason));
    throw new ServiceResponseError(limited ? 429 : response.status, data?.error?.message ?? `HTTP ${response.status}`, data, Number(response.headers.get("retry-after")) || undefined);
  }
  return response;
}

export async function api<T = unknown>(ctx: ConnectorContext, path: string, options?: Options): Promise<T> {
  const response = await request(ctx, path, options);
  if (response.status === 204 || !response.body) return null as T;
  const limit = (path.includes("/attachments/") ? 36 : 16) * 1024 * 1024;
  let size = 0;
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw new ConnectionError(413, CONNECTION_ERROR_CODES.inputInvalid, "Google returned too much data. Request a smaller result.");
      controller.enqueue(chunk);
    },
  }));
  return await new Response(stream).json() as T;
}
