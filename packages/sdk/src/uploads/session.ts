import {
  isUuid,
  TRANSFER_SIGN_WINDOW,
  type SignedPart,
  type TransferPlan,
  type TransferReceipt,
  type TransferRequest,
} from "@cohub/protocol";
import { HttpError, type HttpTransport } from "../transport.js";
import { PublicAssetsApi } from "../apis/public-assets.js";
import type { UploadCheckpoint, UploadInput } from "./types.js";
import { retryUpload, UploadError, uploadPool } from "./transport.js";

type Hooks = {
  progress: (part: number, loaded: number, confirmed?: boolean) => void;
  retry: () => void;
  stall: () => void;
};

async function digest(blob: Blob) {
  const bytes = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

export class TransferSession {
  readonly id: string;
  private readonly path: string;
  private readonly pool;
  private parts = new Map<number, { number: number; etag: string; digest?: string }>();
  private legacy = false;
  private started = false;

  constructor(
    private http: HttpTransport,
    private request: TransferRequest,
    private input: UploadInput,
    private hooks: Hooks,
    id?: string,
  ) {
    this.id = id ?? input.checkpoint?.id ?? crypto.randomUUID();
    this.path = `/api/public-assets/transfers/${encodeURIComponent(this.id)}`;
    this.pool = uploadPool(http);
  }

  private post<T>(action: string, body: unknown, signal: AbortSignal) {
    return retryUpload(
      signal,
      () =>
        this.pool.schedule(signal, () =>
          this.http.request<T>(this.path + action, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
          }),
        ),
      this.hooks.retry,
    );
  }

  private async read(start: number, end: number, signal: AbortSignal) {
    signal.throwIfAborted();
    const file = this.input.file;
    const body =
      "read" in file ? await file.read(start, end, signal) : start === 0 && end === file.size ? file : file.slice(start, end);
    if (body.size !== end - start) throw new UploadError("upload_source_changed");
    return body;
  }

  private async verify(checkpoint: UploadCheckpoint, signal: AbortSignal) {
    const { size, partSize, parts } = checkpoint;
    if (!isUuid(this.id) || size !== this.input.file.size || !Number.isSafeInteger(partSize) || partSize <= 0)
      throw new UploadError("upload_source_changed");
    for (const part of parts) {
      const start = (part.number - 1) * partSize;
      if (!Number.isSafeInteger(part.number) || start < 0 || start >= size) throw new UploadError("upload_source_changed");
      const actual = await this.pool.schedule(signal, async () =>
        digest(await this.read(start, Math.min(start + partSize, size), signal)),
      );
      if (part.digest !== actual) throw new UploadError("upload_source_changed");
      signal.throwIfAborted();
      this.parts.set(part.number, part);
    }
  }

  private async sign(numbers: number[], signal: AbortSignal) {
    const result = await this.post<{ requests: SignedPart[] }>("/parts", { numbers }, signal);
    return result.requests;
  }

  private async multipart(plan: Extract<TransferPlan, { mode: "multipart" }>, signal: AbortSignal) {
    const { partSize } = plan;
    const size = this.input.file.size;
    const count = Math.ceil(size / partSize);
    if (!Number.isSafeInteger(partSize) || partSize < 1 || count > 10_000) throw new UploadError("invalid_upload_plan");
    const remote = new Map(plan.parts.map((part) => [part.number, part.etag]));
    let recovered = 0;
    const pending: number[] = [];
    for (let number = 1; number <= count; number++) {
      const known = this.parts.get(number);
      if (known && remote.get(number) === known.etag) {
        recovered += Math.min(partSize, size - (number - 1) * partSize);
      } else {
        this.parts.delete(number);
        pending.push(number);
      }
    }
    if (recovered) this.hooks.progress(0, recovered, true);
    const requests = new Map(plan.requests.map((p) => [p.number, p]));
    let signing: Promise<void> | undefined;
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        signal.throwIfAborted();
        const index = cursor++;
        const number = pending[index];
        if (!number) return;
        while (!requests.has(number)) {
          if (!signing) {
            const batch = pending.slice(index, index + TRANSFER_SIGN_WINDOW);
            signing = this.sign(batch, signal)
              .then((signed) => {
                for (const part of signed) requests.set(part.number, part);
                if (!requests.has(number)) throw new UploadError("invalid_upload_plan");
              })
              .finally(() => {
                signing = undefined;
              });
          }
          await signing;
        }
        const start = (number - 1) * partSize;
        const end = Math.min(start + partSize, size);
        let checksum: string | undefined;
        const body = async () => {
          const blob = await this.read(start, end, signal);
          if (this.input.onCheckpoint) checksum = await digest(blob);
          return blob;
        };
        const renew = async () => {
          const [part] = await this.sign([number], signal);
          if (part?.number !== number) throw new UploadError("invalid_upload_plan");
          return part;
        };
        const send = (part: SignedPart) =>
          this.pool.put({
            url: part.uploadUrl,
            headers: part.headers,
            body,
            signal,
            onProgress: (bytes) => this.hooks.progress(number, bytes),
            onStall: this.hooks.stall,
            onRetry: () => {
              this.hooks.progress(number, 0);
              this.hooks.retry();
            },
          });
        const part = requests.get(number);
        if (!part) throw new UploadError("invalid_upload_plan");
        const { etag } = await send(Date.parse(part.expiresAt) < Date.now() + 5_000 ? await renew() : part).catch(async (error) => {
          if (!(error instanceof UploadError) || error.status !== 403) throw error;
          return send(await renew());
        });
        signal.throwIfAborted();
        if (!etag) throw new UploadError("upload_etag_missing");
        this.parts.set(number, { number, etag, digest: checksum });
        this.hooks.progress(number, end - start, true);
        if (this.input.onCheckpoint) {
          const parts = [...this.parts.values()].flatMap((p) => (p.digest ? [{ ...p, digest: p.digest }] : []));
          try {
            this.input.onCheckpoint({ id: this.id, size, partSize, parts });
          } catch {}
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.pool.concurrency, pending.length) }, worker));
  }

  async transfer(signal: AbortSignal): Promise<TransferReceipt | undefined> {
    if (this.input.checkpoint && !this.started) await this.verify(this.input.checkpoint, signal);
    this.started = true;
    const plan = await this.post<TransferPlan>("", this.request, signal).catch((error) => {
      if (
        error instanceof HttpError &&
        (error.status === 404 || error.status === 405) &&
        !error.code &&
        this.request.purpose !== "space_upload" &&
        !this.input.checkpoint
      )
        return null;
      throw error;
    });
    signal.throwIfAborted();
    if (!plan) {
      // An old server cannot stage privately. Do not PUT until the caller explicitly commits.
      this.legacy = true;
      return;
    }
    if (plan.mode === "complete") {
      const cp = this.input.checkpoint;
      if (cp && this.parts.size !== Math.ceil(cp.size / cp.partSize)) throw new UploadError("upload_source_changed");
      return plan.result;
    }
    if (plan.mode === "multipart") {
      await this.multipart(plan, signal);
      return;
    }
    if (this.request.purpose !== "space_upload" && this.request.stage) throw new UploadError("upload_staging_unsupported");
    const send = (request: typeof plan.request) =>
      this.pool.put({
        url: request.uploadUrl,
        headers: request.headers,
        body: () => this.read(0, this.input.file.size, signal),
        signal,
        alreadyStored: async () => (await this.post<TransferPlan>("", this.request, signal)).mode === "complete",
        onProgress: (n) => this.hooks.progress(1, n),
        onRetry: this.hooks.retry,
        onStall: this.hooks.stall,
      });
    try {
      await send(plan.request);
    } catch (error) {
      if (!(error instanceof UploadError) || ![403, 409, 412].includes(error.status)) throw error;
      const renewed = await this.post<TransferPlan>("", this.request, signal);
      if (renewed.mode === "complete") return renewed.result;
      if (error.status !== 403) throw error;
      if (renewed.mode !== "single") throw new UploadError("invalid_upload_plan");
      await send(renewed.request);
    }
    signal.throwIfAborted();
    this.hooks.progress(1, this.input.file.size, true);
  }

  async commit(signal: AbortSignal): Promise<TransferReceipt> {
    if (this.legacy && this.request.purpose !== "space_upload") {
      const { purpose, file, spaceId, sessionId } = this.request;
      const asset = await new PublicAssetsApi(this.http).upload({
        purpose,
        spaceId,
        sessionId,
        ...file,
        file: await this.read(0, file.size, signal),
        signal,
        onProgress: (p) => this.hooks.progress(1, p.loadedBytes),
      });
      return {
        transferId: this.id,
        purpose,
        publicUrl: asset.publicUrl,
        objectKey: asset.objectKey,
      };
    }
    const parts = [...this.parts.values()].sort((a, b) => a.number - b.number).map(({ number, etag }) => ({ number, etag }));
    return this.post<TransferReceipt>("/complete", { parts }, signal);
  }

  async cancel() {
    if (this.legacy || (!this.started && !(this.input.checkpoint && isUuid(this.id)))) return;
    const signal = AbortSignal.timeout(20_000);
    await retryUpload(signal, () => this.http.request(this.path, { method: "DELETE", signal })).catch(() => {});
  }
}
