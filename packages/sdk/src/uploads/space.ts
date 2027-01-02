import { batchUploadEntries, type TransferReceipt } from "@cohub/protocol";
import type { SpaceFilesApi } from "../apis/spaces.js";
import { HttpError, type HttpTransport } from "../transport.js";
import type { SpaceFsCreateUploadInput, SpaceFsUploadDestination, SpaceFsUploadEntry } from "../types.js";
import { createTransferTask } from "./index.js";
import { uploadPool, UploadError } from "./transport.js";

export type SpaceUploadEntry = {
  name: string;
  relativePath: string;
  size: number;
  mimeType?: string | null;
  lastModified?: number;
} & ({ file: Blob | (() => Promise<Blob>) } | { downloadUrl: string; transferId?: string });

export type SpaceUploadImport = SpaceFsCreateUploadInput & { spaceId: string; uploadId: string };

export type SpaceUploadProgress = {
  /** Resume this batch after a lost import response without taking a new target version. */
  pendingImport?: SpaceUploadImport;
  stage: "preparing" | "uploading" | "importing" | "done" | "error";
  uploadedBytes: number;
  totalBytes: number;
  importedFiles: number;
  totalFiles: number;
  activeFileIndex?: number;
  activeFileUploadedBytes: number;
};

export type SpaceUploadOptions = {
  resumeImport?: SpaceUploadImport;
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
  let pendingImport = options.resumeImport;
  const report = (stage: SpaceUploadProgress["stage"], activeFileIndex?: number, activeFileUploadedBytes = 0) => {
    options.onProgress?.({
      stage,
      pendingImport,
      activeFileIndex,
      activeFileUploadedBytes,
      uploadedBytes,
      totalBytes,
      importedFiles,
      totalFiles: entries.length,
    });
  };
  async function finish(batch: SpaceUploadImport, resume: boolean) {
    pendingImport = batch;
    report("importing");
    const result = await files
      .finishUpload(batch.uploadId, { entries: batch.entries.map(({ id }) => ({ id })) }, { signal, resume })
      .catch((error) => {
        if (
          error instanceof HttpError &&
          ([400, 404, 410, 422].includes(error.status) ||
            ["upload_conflict", "upload_incomplete", "upload_import_failed", "sandbox_unsupported"].includes(error.code ?? ""))
        )
          pendingImport = undefined;
        report("error");
        throw error;
      });
    uploadIds.push(batch.uploadId);
    uploaded.push(...result.uploaded);
    importedFiles += batch.entries.length;
    pendingImport = undefined;
  }
  try {
    for (const batch of batchUploadEntries(entries, (e) => e.size)) {
      signal.throwIfAborted();
      const metadata = batch.map((e, i) => ({
        id: pendingImport?.entries[i]?.id ?? crypto.randomUUID(),
        name: e.name,
        size: e.size,
        relativePath: e.relativePath,
        lastModified: e.lastModified,
        mimeType: e.mimeType ?? null,
        ...("downloadUrl" in e ? { downloadUrl: e.downloadUrl, transferId: e.transferId } : {}),
      }));
      if (pendingImport) {
        if (
          spaceId !== pendingImport.spaceId ||
          JSON.stringify(destination) !== JSON.stringify(pendingImport.destination) ||
          JSON.stringify(metadata) !== JSON.stringify(pendingImport.entries)
        )
          throw new UploadError("upload_source_changed");
        uploadedBytes += batch.reduce((sum, entry) => sum + entry.size, 0);
        await finish(pendingImport, true);
        continue;
      }
      report("preparing");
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
      await finish({ spaceId, uploadId: plan.uploadId, entries: metadata, destination }, false);
    }
    report("done");
    return { uploaded, uploadIds };
  } catch (error) {
    controller.abort();
    throw error;
  }
}
