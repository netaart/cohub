import { openAsBlob } from "node:fs";
import { putSignedUpload, UploadError } from "@neta-art/cohub";

export { UploadError as HttpPutError };

export async function putLocalFile(input: {
  url: string;
  filePath: string;
  size: number;
  headers?: HeadersInit;
  label: string;
  fetch?: typeof fetch;
}) {
  const body = await openAsBlob(input.filePath);
  if (body.size !== input.size) throw new Error(`File changed: ${input.label}`);
  const headers = new Headers(input.headers);
  if (!headers.has("content-length")) headers.set("content-length", String(body.size));
  await putSignedUpload({ url: input.url, headers: Object.fromEntries(headers), body, fetch: input.fetch });
}
