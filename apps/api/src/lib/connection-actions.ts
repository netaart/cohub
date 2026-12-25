import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ConnectionError, ConnectorDownload, type ConnectorUpload } from "@cohub/core/connections";
import { createLogger } from "@cohub/infra/logging";
import {
  CONNECTION_ACTION_FILE_MAX_BYTES,
  CONNECTION_ACTION_FILE_NAME_HEADER,
  CONNECTION_ERROR_CODES as CODES,
} from "@cohub/protocol";

const logger = createLogger({ serviceName: "cohub-api" });

const JSON_EXAMPLE = "Send JSON { \"input\": { ... } }, or multipart with an \"input\" JSON part and a \"file\" part";

export const connectionActionBodyLimit = bodyLimit({
  maxSize: CONNECTION_ACTION_FILE_MAX_BYTES + 1024 * 1024,
  onError: (c) => c.json({ message: `The request is larger than ${CONNECTION_ACTION_FILE_MAX_BYTES / 1024 / 1024} MB`, code: CODES.inputInvalid }, 413),
});

function answerOf(accept: string | undefined): "result" | "file" | undefined {
  const types = (accept ?? "").split(",").map((entry) => entry.split(";")[0]?.trim()).filter(Boolean);
  if (types.length === 0 || types.includes("*/*")) return undefined;
  if (types.every((type) => type === "application/json")) return "result";
  return types.includes("application/json") ? undefined : "file";
}

export type ConnectionActionRequest = { input: unknown; file: ConnectorUpload | null; answer?: "result" | "file" };

export async function readConnectionActionRequest(c: Context): Promise<ConnectionActionRequest | Response> {
  const answer = answerOf(c.req.header("accept"));
  const invalid = (message: string) => c.json({ message, code: CODES.inputInvalid }, 400);
  if (c.req.header("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return invalid(`Could not read the multipart body. ${JSON_EXAMPLE}`);
    }
    const rawInput = form.get("input");
    let input: unknown = {};
    if (typeof rawInput === "string" && rawInput.trim()) {
      try {
        input = JSON.parse(rawInput);
      } catch {
        return invalid(`The "input" part must be JSON. ${JSON_EXAMPLE}`);
      }
    }
    const part = form.get("file");
    if (part !== null && typeof part === "string") return invalid("The \"file\" part must be a file");
    const file = part
      ? { name: part.name || "file", mediaType: part.type || "application/octet-stream", bytes: new Uint8Array(await part.arrayBuffer()) }
      : null;
    return { input, file, answer };
  }
  const text = await c.req.text();
  try {
    const body = text.trim() ? JSON.parse(text) as { input?: unknown } | null : null;
    return { input: body?.input ?? {}, file: null, answer };
  } catch {
    return invalid(`Request body must be JSON. ${JSON_EXAMPLE}`);
  }
}

export function connectionErrorResponse(c: Context, error: unknown): Response {
  if (!(error instanceof ConnectionError)) throw error;
  if (error.retryAfterSec) c.header("Retry-After", String(error.retryAfterSec));
  return c.json({ message: error.message, code: error.code, scopes: error.scopes, upstream: error.upstream }, error.status);
}

export async function connectionActionResponse(c: Context, run: () => Promise<unknown>): Promise<Response> {
  let result: unknown;
  try {
    result = await run();
  } catch (error) {
    if (error instanceof ConnectionError) {
      // Without the message: services quote what was sent in it.
      logger.warn("[Connections] action failed", {
        path: c.req.path,
        status: error.status,
        code: error.code,
        upstreamCode: error.upstream?.code,
        upstreamLogId: error.upstream?.logId,
      });
    }
    return connectionErrorResponse(c, error);
  }
  if (!(result instanceof ConnectorDownload)) return c.json({ result });
  if (result.size !== null && result.size > CONNECTION_ACTION_FILE_MAX_BYTES) {
    if (!(result.body instanceof Uint8Array)) await result.body.cancel().catch(() => undefined);
    return c.json({ message: `The file is larger than ${CONNECTION_ACTION_FILE_MAX_BYTES / 1024 / 1024} MB`, code: CODES.inputInvalid }, 413);
  }
  const headers = new Headers({
    "Content-Type": result.mediaType,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.name)}`,
    [CONNECTION_ACTION_FILE_NAME_HEADER]: encodeURIComponent(result.name),
    "Cache-Control": "no-store",
  });
  if (result.size !== null) headers.set("Content-Length", String(result.size));
  return new Response(result.body instanceof Uint8Array ? result.body as Uint8Array<ArrayBuffer> : capped(result.body), { status: 200, headers });
}

function capped(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let sent = 0;
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      sent += chunk.byteLength;
      if (sent > CONNECTION_ACTION_FILE_MAX_BYTES) controller.error(new Error(`The file is larger than ${CONNECTION_ACTION_FILE_MAX_BYTES / 1024 / 1024} MB`));
      else controller.enqueue(chunk);
    },
  }));
}
