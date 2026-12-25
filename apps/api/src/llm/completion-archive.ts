import { stringifyChunked } from "@discoveryjs/json-ext";
import type { RunCompletionOutcome } from "./stream-completion.js";

export function completionArchiveResult({ message, usage, aborted, error }: RunCompletionOutcome, startedAt: Date, completedAt: Date) {
  return {
    response: { message, usage, stopReason: message.stopReason, errorMessage: message.errorMessage ?? null },
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime()),
    clientAborted: aborted,
    error,
  };
}

// S3 needs the digest before upload and a replayable body for retries.
export function encodeCompletionArchive(record: object): Buffer {
  let bytes = 0;
  for (const chunk of stringifyChunked(record)) bytes += Buffer.byteLength(chunk);
  const body = Buffer.alloc(bytes + 1);
  let offset = 0;
  for (const chunk of stringifyChunked(record)) {
    offset += body.write(chunk, offset);
  }
  if (offset !== bytes) throw new Error("Completion archive length changed during encoding");
  body[offset] = 0x0a;
  return body;
}
