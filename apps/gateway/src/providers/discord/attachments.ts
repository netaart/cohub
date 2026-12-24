import { readResponseBufferLimited, safeFetch } from "@cohub/infra/safe-fetch";
import type { GatewayMediaItem } from "@cohub/protocol/gateway";
import { sniffImageMimeType } from "@cohub/protocol/core";
import { imageExtensionFromMimeType, sanitizeFilename } from "../../media/mime.js";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TRANSIENT = new Set(["EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

class TemporaryDownloadError extends Error {}

async function download(url: string, signal: AbortSignal) {
  const label = "Discord attachment";
  const response = await safeFetch({ url, label, timeoutMs: 0, init: { signal } });
  if (!response.ok || Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 408 || response.status === 429 || response.status >= 500) throw new TemporaryDownloadError(`Attachment download failed: ${response.status}`);
    return null;
  }
  return readResponseBufferLimited(response, MAX_FILE_BYTES, label);
}

export async function discordFile(item: GatewayMediaItem, signal?: AbortSignal) {
  const name = sanitizeFilename(item.filename, item.kind);
  if (item.source.type === "base64") {
    if (Buffer.byteLength(item.source.data, "base64") > MAX_FILE_BYTES) return null;
    return { name, attachment: Buffer.from(item.source.data, "base64") };
  }
  if (!item.source.url.startsWith("https://")) return null;
  const timeout = AbortSignal.timeout(12_000);
  const attachment = await download(item.source.url, signal ? AbortSignal.any([signal, timeout]) : timeout).catch((error: unknown) => {
    signal?.throwIfAborted();
    const failure = error as { code?: string; cause?: { code?: string } } | null;
    if (timeout.aborted || error instanceof TemporaryDownloadError || TRANSIENT.has(failure?.cause?.code ?? failure?.code ?? "")) throw error;
    return null;
  });
  if (!attachment) return null;
  if (item.kind !== "image") return { name, attachment };
  const mime = sniffImageMimeType(attachment);
  if (!mime) return null;
  return { name: `${name.replace(/\.[^.]+$/, "")}.${imageExtensionFromMimeType(mime)}`, attachment };
}
