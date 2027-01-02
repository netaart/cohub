import type { TransferAsset, TransferPart } from "@cohub/protocol";
import type { UploadError } from "./transport.js";

export type UploadPhase =
  | "queued"
  | "preparing"
  | "uploading"
  | "stalled"
  | "retrying"
  | "offline"
  | "paused"
  | "staged"
  | "committing"
  | "completed"
  | "failed"
  | "cancelled";
export type UploadSnapshot = Readonly<{
  id: string;
  phase: UploadPhase;
  totalBytes: number;
  loadedBytes: number;
  confirmedBytes: number;
  ratio: number;
  speed: number | null;
  remainingSeconds: number | null;
  retryCount: number;
  error: UploadError | null;
}>;

export type UploadCheckpoint = {
  id: string;
  size: number;
  partSize: number;
  parts: (TransferPart & { digest: string })[];
};

export type UploadSource =
  | Blob
  | {
      size: number;
      name?: string;
      type?: string;
      /** Read a repeatable, immutable byte range. End is exclusive. */
      read(start: number, end: number, signal: AbortSignal): Promise<Blob>;
    };

export type UploadInput = {
  file: UploadSource;
  filename?: string;
  mimeType?: string;
  spaceId?: string;
  sessionId?: string;
  signal?: AbortSignal;
  onProgress?: (snapshot: UploadSnapshot) => void;
  /** Opt in to cross-process recovery. Only multipart uploads can be checkpointed. */
  checkpoint?: UploadCheckpoint;
  onCheckpoint?: (value: UploadCheckpoint) => void;
};

export interface UploadTask<T = TransferAsset> {
  getSnapshot(): UploadSnapshot;
  subscribe(listener: (snapshot: UploadSnapshot) => void): () => void;
  pause(): void;
  resume(): void;
  retry(): void;
  cancel(): void;
  /** Abort the pending send without discarding staged parts. Already accepted commits cannot be revoked. */
  commit(options?: { signal?: AbortSignal }): Promise<T>;
}
