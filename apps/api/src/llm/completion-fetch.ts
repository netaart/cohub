const STREAM_THRESHOLD = 1024 * 1024;
const CHUNK_CHARS = 64 * 1024;

// Node fetch uses Blob.size for Content-Length and calls stream() again on 307/308.
class JsonBody extends Blob {
  readonly #json: string;
  readonly #size: number;

  constructor(json: string) {
    super([], { type: "application/json" });
    this.#json = json;
    this.#size = Buffer.byteLength(json);
  }

  override get size() {
    return this.#size;
  }

  override async text() {
    return this.#json;
  }

  override async bytes() {
    return new TextEncoder().encode(this.#json);
  }

  override async arrayBuffer() {
    return (await this.bytes()).buffer;
  }

  override slice(start?: number, end?: number, type?: string) {
    return new Blob([this.#json]).slice(start, end, type);
  }

  override stream() {
    const json = this.#json;
    let offset = 0;
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        let end = Math.min(offset + CHUNK_CHARS, json.length);
        const last = json.charCodeAt(end - 1);
        if (end < json.length && last >= 0xd800 && last <= 0xdbff) end--;
        controller.enqueue(Buffer.from(json.slice(offset, end)));
        offset = end;
        if (offset === json.length) controller.close();
      },
    });
  }
}

export function completionRequestInit(init?: RequestInit) {
  const json = init?.body;
  if (typeof json !== "string" || json.length < STREAM_THRESHOLD) return init;
  const type = new Headers(init?.headers).get("content-type");
  if (!type?.toLowerCase().startsWith("application/json")) return init;
  return { ...init, body: new JsonBody(json) };
}

export const completionFetch: typeof fetch = (url, init) => fetch(url, completionRequestInit(init));
