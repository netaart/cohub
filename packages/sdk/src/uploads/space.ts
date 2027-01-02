import { batchUploadEntries, type TransferReceipt } from "@cohub/protocol";
import type { SpaceFilesApi } from "../apis/spaces.js";
import type { HttpTransport } from "../transport.js";
import type { SpaceFsUploadDestination, SpaceFsUploadEntry } from "../types.js";
import { createTransferTask } from "./index.js";
import { uploadPool, UploadError } from "./transport.js";

export type SpaceUploadEntry = {
  name: string;
  relativePath: string;
  size: number;
  mimeType?: string | null;
  lastModified?: number;
} & ({ file: Blob | (() => Promise<Blob>) } | { downloadUrl: string; transferId?: string });

export type SpaceUploadProgress = {
  stage: "preparing" | "uploading" | "importing" | "done";
  uploadedBytes: number;
  totalBytes: number;
  importedFiles: number;
  totalFiles: number;
  /** Index and bytes for the changed file only; other files may be active concurrently. */
  activeFileIndex?: number;
  activeFileUploadedBytes: number;
};

export type SpaceUploadOptions = {
  entries: readonly SpaceUploadEntry[];
  destination: SpaceFsUploadDestination;
  signal?: AbortSignal;
  onProgress?: (event: SpaceUploadProgress) => void;
  onUploaded?: (index: number) => void;
};

export async function uploadEntries(http: HttpTransport, spaceId: string, files: SpaceFilesApi, options: SpaceUploadOptions) {
  const pool = uploadPool(http);
  const { entries, destination } = options;
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  const uploaded: SpaceFsUploadEntry[] = [];
  const uploadIds: string[] = [];
  const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
  let uploadedBytes = 0;
  let importedFiles = 0;
  const report = (stage: SpaceUploadProgress["stage"], activeFileIndex?: number, activeFileUploadedBytes = 0) => {
    options.onProgress?.({
      stage,
      activeFileIndex,
      activeFileUploadedBytes,
      uploadedBytes,
      totalBytes,
      importedFiles,
      totalFiles: entries.length,
    });
  };
  try {
    for (const batch of batchUploadEntries(entries, (e) => e.size)) {
      signal.throwIfAborted();
      report("preparing");
      const metadata = batch.map((e) => ({
        id: crypto.randomUUID(),
        name: e.name,
        size: e.size,
        relativePath: e.relativePath,
        lastModified: e.lastModified,
        mimeType: e.mimeType ?? null,
        ...("downloadUrl" in e ? { downloadUrl: e.downloadUrl, transferId: e.transferId } : {}),
      }));
      const plan = await files.createUpload(
        { destination, entries: metadata, resumable: true },
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        },
      );
      const byId = new Map(plan.entries.map((p) => [p.id, p]));
      let cursor = 0;
      const worker = async () => {
        while (cursor < batch.length) {
          signal.throwIfAborted();
          const index = cursor++;
          const entry = batch[index];
          const ref = metadata[index];
          if (!entry || !ref) throw new UploadError("upload_plan_incomplete");
          const planned = byId.get(ref.id);
          if (!planned) throw new UploadError("upload_plan_incomplete");
          let loaded = 0;
          let updated = 0;
          const progress = (bytes: number) => {
            const now = Date.now();
            if (signal.aborted || (bytes < entry.size && now - updated < 200)) return;
            updated = now;
            uploadedBytes += bytes - loaded;
            loaded = bytes;
            report("uploading", importedFiles + index, loaded);
          };
          if ("file" in entry) {
            const file = typeof entry.file === "function" ? await entry.file() : entry.file;
            if (entry.size !== file.size) throw new UploadError("upload_source_changed");
            progress(0);
            if (planned.transferId) {
              await createTransferTask<TransferReceipt>(
                http,
                {
                  purpose: "space_upload",
                  spaceId,
                  uploadId: plan.uploadId,
                  entryId: planned.id,
                },
                {
                  file,
                  signal,
                  onProgress: (snapshot) => progress(snapshot.loadedBytes),
                },
                planned.transferId,
              ).commit();
            } else if (planned.uploadUrl) {
              await pool.put({
                url: planned.uploadUrl,
                headers: planned.headers,
                body: file,
                signal,
                onProgress: progress,
              });
            } else throw new UploadError("upload_plan_incomplete");
            options.onUploaded?.(importedFiles + index);
          } else uploadedBytes += entry.size;
        }
      };
      await Promise.all(Array.from({ length: Math.min(pool.concurrency, batch.length) }, worker));
      report("importing");
      const result = await files.finishUpload(plan.uploadId, { entries: metadata.map(({ id }) => ({ id })) }, { signal });
      uploadIds.push(plan.uploadId);
      uploaded.push(...result.uploaded);
      importedFiles += batch.length;
    }
    report("done");
    return { uploaded, uploadIds };
  } catch (error) {
    controller.abort();
    throw error;
  }
}
