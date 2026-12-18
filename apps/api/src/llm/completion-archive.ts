import { stringifyChunked, stringifyInfo } from "@discoveryjs/json-ext";

// S3 needs the digest before upload and a replayable body for retries.
export function encodeCompletionArchive(record: object): Buffer {
  const { bytes } = stringifyInfo(record);
  const body = Buffer.alloc(bytes + 1);
  let offset = 0;
  for (const chunk of stringifyChunked(record)) {
    const size = Buffer.byteLength(chunk);
    // stringifyInfo can underestimate integers serialized in exponential notation.
    if (offset + size > bytes) return Buffer.from(`${JSON.stringify(record)}\n`);
    offset += body.write(chunk, offset);
  }
  body[offset] = 0x0a;
  return body.subarray(0, offset + 1);
}
