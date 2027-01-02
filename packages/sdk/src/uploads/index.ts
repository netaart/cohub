import {
  UPLOAD_MAX_FILE_BYTES,
  type TransferAsset,
  type TransferPurpose,
  type TransferReceipt,
  type TransferRequest,
} from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";
import { TransferSession } from "./session.js";
import { UploadError, uploadError } from "./transport.js";
import type { UploadInput, UploadPhase, UploadSnapshot, UploadTask } from "./types.js";

export type {
  UploadInput,
  UploadCheckpoint,
  UploadPhase,
  UploadSnapshot,
  UploadSource,
  UploadTask,
} from "./types.js";
export type { TransferAsset } from "@cohub/protocol";
export {
  UploadError,
  type UploadOptions,
  type UploadPut,
} from "./transport.js";

function notify<T>(listener: (value: T) => void, value: T) {
  try {
    listener(value);
  } catch {}
}

export function createTransferTask<T extends TransferReceipt>(
  http: HttpTransport,
  request: TransferRequest,
  input: UploadInput,
  id?: string,
): UploadTask<T> {
  const totalBytes = input.file.size;
  const listeners = new Set<(value: UploadSnapshot) => void>();
  if (input.onProgress) listeners.add(input.onProgress);
  const inFlight = new Map<number, number>();
  let confirmed = 0;
  let retries = 0;
  let run: AbortController | undefined;
  let pending:
    | {
        promise: Promise<T>;
        resolve: (value: T) => void;
        reject: (reason: unknown) => void;
      }
    | undefined;
  let stamp = 0;
  let previous = 0;
  let speed: number | null = null;
  let lastUpdate = 0;
  const session = new TransferSession(
    http,
    request,
    input,
    {
      progress(part, loaded, done) {
        if (done) {
          confirmed += loaded;
          inFlight.delete(part);
        } else inFlight.set(part, loaded);
        publish("uploading");
      },
      retry() {
        retries++;
        publish("retrying");
      },
      stall() {
        publish("stalled");
      },
    },
    id,
  );
  let state: UploadSnapshot = {
    id: session.id,
    totalBytes,
    phase: "queued",
    loadedBytes: 0,
    confirmedBytes: 0,
    ratio: 0,
    speed: null,
    remainingSeconds: null,
    retryCount: 0,
    error: null,
  };
  function publish(phase: UploadPhase, error: UploadError | null = null) {
    const now = Date.now();
    if (phase === "uploading" && state.phase === phase && now - lastUpdate < 200) return;
    lastUpdate = now;
    const loaded = Math.min(totalBytes, confirmed + [...inFlight.values()].reduce((a, b) => a + b, 0));
    if (phase !== "uploading" || !stamp || loaded < previous) {
      stamp = now;
      previous = loaded;
      speed = null;
    } else if (now - stamp >= 600) {
      const current = ((loaded - previous) * 1000) / (now - stamp);
      speed = speed ? 0.7 * speed + 0.3 * current : current;
      stamp = now;
      previous = loaded;
    }
    state = Object.freeze({
      ...state,
      phase,
      loadedBytes: loaded,
      confirmedBytes: confirmed,
      ratio: totalBytes > 0 ? loaded / totalBytes : 0,
      speed,
      remainingSeconds: speed ? Math.ceil((totalBytes - loaded) / speed) : null,
      retryCount: retries,
      error,
    });
    for (const listener of listeners) notify(listener, state);
  }
  const terminal = () => state.phase === "cancelled" || state.phase === "completed";
  let committing = false;
  const ownsTask = request.purpose === "chat_attachment" && request.stage;
  const offline = () => {
    if (run && !committing) suspend("offline");
  };
  const online = () => {
    if (state.phase === "offline" && globalThis.navigator?.onLine !== false) void start();
  };
  const cleanup = () => {
    input.signal?.removeEventListener("abort", cancel);
    globalThis.removeEventListener?.("offline", offline);
    globalThis.removeEventListener?.("online", online);
    globalThis.removeEventListener?.("pageshow", online);
    listeners.clear();
  };
  function suspend(phase: "paused" | "offline") {
    run?.abort();
    run = undefined;
    inFlight.clear();
    publish(phase);
  }
  function cancel() {
    if (terminal()) return;
    run?.abort();
    run = undefined;
    pending?.reject(new DOMException("Upload cancelled", "AbortError"));
    publish("cancelled");
    cleanup();
    void session.cancel();
  }
  async function start(staged = false) {
    if (run || terminal()) return;
    if (globalThis.navigator?.onLine === false && typeof globalThis.addEventListener === "function") {
      suspend("offline");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    run = controller;
    try {
      if (totalBytes > UPLOAD_MAX_FILE_BYTES) throw new UploadError("file_too_large", 413);
      if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) throw new UploadError("invalid_file_size", 400);
      let result: TransferReceipt | undefined;
      if (!staged) {
        inFlight.clear();
        publish("preparing");
        signal.throwIfAborted();
        confirmed = 0;
        result = await session.transfer(signal);
        signal.throwIfAborted();
      }
      if (!pending && !result) {
        run = undefined;
        publish("staged");
        return;
      }
      if (!result) {
        committing = true;
        publish("committing");
        result = await session.commit(signal);
        signal.throwIfAborted();
      }
      if (result.purpose !== request.purpose || result.transferId !== session.id) throw new UploadError("invalid_upload_receipt");
      confirmed = totalBytes;
      inFlight.clear();
      pending ??= deferred<T>();
      pending.resolve(result as T);
      publish("completed");
      cleanup();
    } catch (cause) {
      if (signal.aborted) return;
      controller.abort();
      run = undefined;
      const error = uploadError(cause);
      pending?.reject(error);
      pending = undefined;
      inFlight.clear();
      committing = false;
      publish("failed", error);
      if (!ownsTask) cleanup();
    }
  }
  if (input.signal?.aborted) cancel();
  else {
    input.signal?.addEventListener("abort", cancel, { once: true });
    globalThis.addEventListener?.("offline", offline);
    globalThis.addEventListener?.("online", online);
    globalThis.addEventListener?.("pageshow", online);
    queueMicrotask(() => {
      if (state.phase === "queued") void start();
    });
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (!terminal()) listeners.add(listener);
      notify(listener, state);
      return () => listeners.delete(listener);
    },
    pause() {
      if (!terminal() && !committing && state.phase !== "staged") suspend("paused");
    },
    resume() {
      if (state.phase === "paused" || state.phase === "offline") void start();
    },
    retry() {
      if (state.phase === "failed") void start();
    },
    cancel,
    commit({ signal } = {}) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (state.phase === "cancelled") return Promise.reject(new DOMException("Upload cancelled", "AbortError"));
      if (pending) return pending.promise;
      const result = deferred<T>();
      pending = result;
      if (signal) {
        const withdraw = () => {
          if (pending !== result || terminal()) return;
          pending = undefined;
          result.reject(signal.reason);
          if (committing) {
            run?.abort();
            run = undefined;
            committing = false;
            publish("staged");
          }
        };
        const cleanup = () => signal.removeEventListener("abort", withdraw);
        signal.addEventListener("abort", withdraw, { once: true });
        void result.promise.then(cleanup, cleanup);
      }
      if (state.phase !== "paused") void start(state.phase === "staged");
      return result.promise;
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { resolve, reject, promise };
}

export class UploadsApi {
  constructor(private readonly http: HttpTransport) {}

  private task(purpose: TransferPurpose, input: UploadInput, stage = false) {
    const { file, spaceId, sessionId } = input;
    return createTransferTask<TransferAsset>(
      this.http,
      {
        purpose,
        spaceId,
        sessionId,
        stage,
        file: {
          size: file.size,
          mimeType: input.mimeType || file.type || "application/octet-stream",
          filename: input.filename ?? ("name" in file ? file.name : undefined),
        },
      },
      input,
    );
  }

  prepareChatAttachment(input: UploadInput) {
    return this.task("chat_attachment", input, true);
  }

  async commitAll(tasks: readonly UploadTask[], options: { signal?: AbortSignal } = {}) {
    const { signal } = options;
    signal?.throwIfAborted();
    const stopped = deferred<never>();
    const abort = () => stopped.reject(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const unsubscribe: (() => void)[] = [];
    try {
      const ready = tasks.map(
        (task) =>
          new Promise<void>((resolve, reject) => {
            unsubscribe.push(
              task.subscribe(({ phase, error }) => {
                if (phase === "staged" || phase === "completed") resolve();
                if (phase === "failed" || phase === "cancelled") reject(error ?? new UploadError("upload_cancelled"));
              }),
            );
          }),
      );
      await Promise.race([Promise.all(ready), stopped.promise]);
      signal?.throwIfAborted();
      return await Promise.race([Promise.all(tasks.map((task) => task.commit({ signal }))), stopped.promise]);
    } finally {
      signal?.removeEventListener("abort", abort);
      for (const stop of unsubscribe) stop();
    }
  }
  chatAttachment(input: UploadInput) {
    return this.task("chat_attachment", input).commit();
  }
  generationInput(input: UploadInput) {
    return this.task("generation_input", input).commit();
  }
  appSource(input: UploadInput & { spaceId: string; sessionId: string }) {
    return this.task("app_source", input).commit();
  }
}
