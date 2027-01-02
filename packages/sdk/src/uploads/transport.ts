import { HttpError, type HttpTransport } from "../transport.js";

export type UploadPut = {
  url: string;
  headers?: Record<string, string>;
  body: Blob;
  signal: AbortSignal;
  onProgress: (bytes: number) => void;
};

export type UploadOptions = {
  /** Shared by all files and parts in this client. */
  concurrency?: number;
  put?: (request: UploadPut) => Promise<{ etag?: string | null }>;
  idleTimeoutMs?: number;
};

export class UploadError extends Error {
  override name = "UploadError";
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly retryAfterSeconds?: number,
  ) {
    super(`${code.replaceAll("_", " ")}${status ? ` (HTTP ${status})` : ""}`);
  }
}

export function uploadError(error: unknown) {
  if (error instanceof UploadError) return error;
  if (error instanceof HttpError)
    return new UploadError(
      error.code ?? "upload_failed",
      error.status,
      (error.body as { retryAfterSeconds?: number })?.retryAfterSeconds,
    );
  return new UploadError((error as Error)?.name === "TimeoutError" ? "upload_timeout" : "upload_network_error");
}

export function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function retryUpload<T>(signal: AbortSignal, work: (attempt: number) => Promise<T>, onRetry?: () => void) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await work(attempt);
    } catch (cause) {
      signal.throwIfAborted();
      const error = uploadError(cause);
      const retryable =
        error.code === "upload_busy" ||
        error.code === "upload_timeout" ||
        error.code === "upload_network_error" ||
        [408, 411, 425, 429, 500, 502, 503, 504].includes(error.status);
      const permanent = ["upload_import_failed", "sandbox_unsupported", "upload_rate_limited"].includes(error.code);
      if (permanent || !retryable || attempt >= 4 || (error.retryAfterSeconds ?? 0) > 30 || (cause as Error)?.name === "AbortError")
        throw cause;
      onRetry?.();
      await delay(Math.max((error.retryAfterSeconds ?? 0) * 1000, (250 + 200 * Math.random()) * 2 ** attempt), signal);
    }
  }
}

function putFailure(status: number, after: string | null) {
  const seconds = Number(after);
  const retryAfter = Number.isFinite(seconds) ? seconds : Math.ceil((Date.parse(after ?? "") - Date.now()) / 1000);
  return new UploadError(status ? "upload_failed" : "upload_network_error", status, retryAfter > 0 ? retryAfter : undefined);
}

function xhrPut({ url, headers, body, signal, onProgress }: UploadPut) {
  return new Promise<{ etag: string | null }>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => {
      xhr.abort();
      reject(signal.reason);
    };
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.open("PUT", url);
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (name.toLowerCase() !== "content-length" && !/[\r\n\0]/.test(value)) xhr.setRequestHeader(name, value);
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve({ etag: xhr.getResponseHeader?.("etag") ?? null });
      else reject(putFailure(xhr.status, xhr.getResponseHeader?.("retry-after")));
    };
    xhr.onerror = () => reject(putFailure(0, null));
    xhr.onabort = () => reject(signal.reason ?? new DOMException("Upload cancelled", "AbortError"));
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}

async function fetchPut(request: UploadPut, fetcher: HttpTransport["fetchExternal"]) {
  const { url, headers, body, signal } = request;
  const response = await fetcher(url, {
    method: "PUT",
    body,
    headers,
    signal,
    credentials: "omit",
    redirect: "error",
  });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw putFailure(response.status, response.headers.get("retry-after"));
  return { etag: response.headers.get("etag") };
}

export type PutRequest = {
  url: string;
  body: Blob | (() => Promise<Blob>);
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (bytes: number) => void;
  /** A lost single PUT response can be reconciled before spending bandwidth again. */
  alreadyStored?: () => Promise<boolean>;
  onRetry?: () => void;
  onStall?: () => void;
  fetch?: typeof fetch;
};

/** FIFO permits cover single attempts only. Neither backoff nor offline tasks hold a slot. */
export class UploadPool {
  readonly concurrency: number;
  private limit: number;
  private active = 0;
  private waiting = new Set<() => void>();
  private successes = 0;

  constructor(
    private readonly options: UploadOptions = {},
    private readonly externalFetch?: HttpTransport["fetchExternal"],
  ) {
    const mobile = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    this.limit = this.concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency || (mobile ? 2 : 3))));
  }

  private drain() {
    for (const run of this.waiting) {
      if (this.active >= this.limit) break;
      this.waiting.delete(run);
      run();
    }
  }

  async schedule<T>(signal: AbortSignal, work: () => Promise<T>) {
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const run = () => {
        signal.removeEventListener("abort", abort);
        this.active++;
        resolve();
      };
      const abort = () => {
        this.waiting.delete(run);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      this.waiting.add(run);
      this.drain();
    });
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      this.active--;
      this.drain();
    }
  }

  put(input: PutRequest) {
    const signal = input.signal ?? new AbortController().signal;
    return retryUpload(
      signal,
      async (attempt) => {
        if (attempt && (await input.alreadyStored?.())) return { etag: null };
        return this.schedule(signal, () => this.attempt(input, signal));
      },
      () => {
        this.successes = 0;
        this.limit = Math.max(1, this.limit - 1);
        input.onRetry?.();
      },
    );
  }

  private async attempt(input: PutRequest, parent: AbortSignal) {
    const body = typeof input.body === "function" ? await input.body() : input.body;
    parent.throwIfAborted();
    const controller = new AbortController();
    const signal = AbortSignal.any([parent, controller.signal]);
    const xhr = !input.fetch && !!input.onProgress && typeof XMLHttpRequest === "function";
    const put =
      this.options.put ?? (xhr ? xhrPut : (request: UploadPut) => fetchPut(request, input.fetch ?? this.externalFetch ?? fetch));
    let last = 0;
    let stamp = Date.now();
    let warned = false;
    // A fetch-only adapter may not report any bytes until the entire request finishes.
    const timeout = this.options.idleTimeoutMs ?? (xhr ? 45_000 : Math.max(120_000, (body.size / 8192) * 1000));
    let hidden = typeof document !== "undefined" && document.hidden;
    const visibility = () => {
      hidden = document.hidden;
      if (!hidden) stamp = Date.now();
    };
    if (xhr && typeof document !== "undefined") document.addEventListener("visibilitychange", visibility);
    const watchdog = setInterval(
      () => {
        if (xhr && hidden) return;
        const elapsed = Date.now() - stamp;
        if (elapsed >= timeout) controller.abort(new DOMException("Upload timed out", "TimeoutError"));
        else if (!warned && elapsed >= 10_000 && (xhr || last > 0)) {
          warned = true;
          input.onStall?.();
        }
      },
      Math.min(1000, timeout),
    );
    try {
      const result = await put({
        url: input.url,
        headers: input.headers,
        body,
        signal,
        onProgress(bytes) {
          if (signal.aborted || bytes <= last) return;
          last = Math.min(bytes, body.size);
          stamp = Date.now();
          warned = false;
          input.onProgress?.(last);
        },
      });
      signal.throwIfAborted();
      if (last < body.size || !last) input.onProgress?.(body.size);
      if (++this.successes >= 4) {
        this.limit = Math.min(this.limit + 1, this.concurrency);
        this.successes = 0;
      }
      return result;
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      clearInterval(watchdog);
      if (xhr && typeof document !== "undefined") document.removeEventListener("visibilitychange", visibility);
    }
  }
}

/** Execute a standalone pre-signed PUT. Conflict and overwrite policies stay with the issuer. */
export function putSignedUpload(input: PutRequest) {
  return new UploadPool().put(input);
}

const pools = new WeakMap<HttpTransport, UploadPool>();
export function uploadPool(transport: HttpTransport) {
  let pool = pools.get(transport);
  if (!pool) {
    pool = new UploadPool(transport.uploads, transport.fetchExternal?.bind(transport));
    pools.set(transport, pool);
  }
  return pool;
}
