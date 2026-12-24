import { CONNECTION_ACTION_FILE_NAME_HEADER, type ConnectionActionFile } from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

export type ConnectionActionOptions = {
  /** For `upload` actions: the file the action takes. A `File` keeps its name; a `Blob` is named by `fileName`. */
  file?: Blob;
  fileName?: string;
};

export function connectionActionInit(input: Record<string, unknown>, options: ConnectionActionOptions = {}, accept: "json" | "file" = "json"): RequestInit {
  const headers: Record<string, string> = { Accept: accept === "json" ? "application/json" : "application/octet-stream" };
  if (!options.file) {
    return { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ input }) };
  }
  const form = new FormData();
  form.set("input", JSON.stringify(input));
  const name = options.fileName ?? (typeof File !== "undefined" && options.file instanceof File ? options.file.name : "file");
  form.set("file", options.file, name);
  return { method: "POST", headers, body: form };
}

export async function downloadConnectionAction(transport: HttpTransport, path: string, input: Record<string, unknown>): Promise<ConnectionActionFile> {
  const { response } = await transport.raw(path, connectionActionInit(input, {}, "file"));
  const encoded = response.headers.get(CONNECTION_ACTION_FILE_NAME_HEADER);
  let name = "file";
  if (encoded) {
    try {
      name = decodeURIComponent(encoded);
    } catch {
      name = encoded;
    }
  }
  const blob = await response.blob();
  return { name, type: blob.type || response.headers.get("content-type") || "application/octet-stream", blob };
}
