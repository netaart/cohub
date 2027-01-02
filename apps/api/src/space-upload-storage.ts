import { randomUUID } from "node:crypto";
import { spaceUploadImportKey as completeKey, type SpaceUploadImport } from "@cohub/infra/agent-queue";
import { TRANSFER_TTL_SECONDS as UPLOAD_TTL_SECONDS } from "@cohub/protocol";
import type { SpaceFsUploadTargetVersion } from "@cohub/protocol/fs";
import { config } from "./config.js";
import { redisCommandClient } from "./redis.js";
import { createUserUploadGetUrl, createUserUploadPutUrl } from "./user-upload-storage.js";

export type SpaceUploadManifestEntry = {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  mimeType: string | null;
  /** Private staging object when client PUTs. Absent when entry is remote (downloadUrl). */
  objectKey?: string;
  transferId?: string;
  /** Durable public URL already uploaded elsewhere; complete pulls from this. */
  downloadUrl?: string;
  /** Target version captured before the client began uploading. */
  targetVersion?: SpaceFsUploadTargetVersion;
};

export type SpaceUploadDestination =
  | { kind: "workspace"; targetDir?: string }
  | { kind: "sandbox_tmp"; sessionId?: string };

export type SpaceUploadManifest = {
  uploadId: string;
  spaceId: string;
  userId: string;
  destination: SpaceUploadDestination;
  entries: SpaceUploadManifestEntry[];
  createdAt: string;
  expiresAt: string;
};

export const createSpaceUploadId = () => randomUUID();

export const buildSpaceUploadObjectKey = (input: { spaceId: string; uploadId: string; entryId: string }) => {
  const envPrefix = config.env === "prod" ? "" : `${config.env}/`;
  return `${envPrefix}uploads/${input.spaceId}/${input.uploadId}/${input.entryId}`;
};

const manifestKey = (spaceId: string, uploadId: string) => `space:fs:upload:${spaceId}:${uploadId}`;

export const saveSpaceUploadManifest = async (manifest: SpaceUploadManifest) => {
  await redisCommandClient.set(
    manifestKey(manifest.spaceId, manifest.uploadId),
    JSON.stringify(manifest),
    "EX",
    UPLOAD_TTL_SECONDS,
  );
};

export const getSpaceUploadManifest = async (spaceId: string, uploadId: string) => {
  const raw = await redisCommandClient.get(manifestKey(spaceId, uploadId));
  return raw ? JSON.parse(raw) as SpaceUploadManifest : null;
};

export const deleteSpaceUploadManifest = async (spaceId: string, uploadId: string) => {
  await redisCommandClient.del(manifestKey(spaceId, uploadId));
};

export async function readSpaceImport(spaceId: string, uploadId: string, userId: string) {
  const value = await redisCommandClient.get(completeKey(spaceId, uploadId));
  if (!value || value === "pending") return null;
  const record = JSON.parse(value) as SpaceUploadImport;
  return record.userId === userId ? record : null;
}

export async function saveSpaceImport(spaceId: string, uploadId: string, record: SpaceUploadImport) {
  const key = completeKey(spaceId, uploadId);
  if ("result" in record) {
    await redisCommandClient.set(key, JSON.stringify(record), "EX", UPLOAD_TTL_SECONDS);
    return;
  }
  // A fast worker can publish its receipt before queue.add returns.
  await redisCommandClient.eval(`
    if redis.call('GET', KEYS[1]) == 'pending' then
      redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
    end
  `, 1, key, JSON.stringify(record), UPLOAD_TTL_SECONDS);
}

export const beginSpaceUploadComplete = async (spaceId: string, uploadId: string) => {
  const key = completeKey(spaceId, uploadId);
  const ok = await redisCommandClient.set(key, "pending", "EX", UPLOAD_TTL_SECONDS, "NX");
  if (ok === "OK") return { acquired: true as const };
  const existing = await redisCommandClient.get(key);
  return { acquired: false as const, started: !!existing && existing !== "pending" };
};

export const cancelSpaceUploadComplete = async (spaceId: string, uploadId: string) => {
  const key = completeKey(spaceId, uploadId);
  await redisCommandClient.eval("if redis.call('GET',KEYS[1]) == 'pending' then return redis.call('DEL',KEYS[1]) end", 1, key);
};

export const createPresignedPutUrl = (
  objectKey: string,
  contentType: string | null | undefined,
  contentLength: number,
) =>
  createUserUploadPutUrl({
    kind: "space_upload",
    objectKey,
    contentType,
    contentLength,
  });

export const createPresignedGetUrl = (objectKey: string) =>
  createUserUploadGetUrl("space_upload", objectKey);
