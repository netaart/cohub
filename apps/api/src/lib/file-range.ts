import type { Context } from "hono";

export type RangeFile = {
  size: number;
  mimeType: string | null;
  open(start: number, length: number): ReadableStream<Uint8Array>;
};

function parseRange(value: string | undefined, size: number) {
  if (!value) return null;
  const match = value.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (!match[1] && !match[2])) return "invalid" as const;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return "invalid" as const;
  return { start, end };
}

export function fileRangeResponse(c: Context, file: RangeFile, headers: Record<string, string>) {
  const range = parseRange(c.req.header("range"), file.size);
  if (range === "invalid") return c.body(null, 416, { ...headers, "content-range": `bytes */${file.size}` });
  const start = range?.start ?? 0;
  const length = range ? range.end - start + 1 : file.size;
  const body = c.req.method === "HEAD" || !length ? null : file.open(start, length);
  return c.newResponse(body, range ? 206 : 200, {
    ...headers,
    "accept-ranges": "bytes",
    "content-length": String(length),
    "content-type": file.mimeType ?? "application/octet-stream",
    ...(range ? { "content-range": `bytes ${start}-${range.end}/${file.size}` } : {}),
  });
}
