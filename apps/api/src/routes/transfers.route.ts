import { TRANSFER_MULTIPART_THRESHOLD, TRANSFER_PART_BYTES, type TransferRequest, type TransferPart } from "@cohub/protocol";
import { isUuid } from "@cohub/protocol/identifiers";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requireValidId, useAuth } from "../lib/middleware.js";
import { hasPermission } from "../permissions.js";
import {
  assetUploadMetadata,
  assertPublicAssetUploadFile,
  buildPublicAssetObjectKey,
  PublicAssetValidationError,
} from "../public-asset-storage.js";
import { buildChatAttachmentPublicUrl } from "../user-upload-storage.js";
import { getSpaceUploadManifest } from "../space-upload-storage.js";
import { consumeUploadQuota, releaseUploadReservation, UploadRateLimitError, uploadRateLimitedResponse } from "../upload-quota.js";
import { redisCommandClient as redis } from "../redis.js";
import { getTransfer, limitTransferRequests, withTransfer } from "../transfer-session.js";
import {
  abortTransfer,
  completeTransfer,
  initiateMultipart,
  resumeTransfer,
  signParts,
  TransferError,
  type Transfer,
} from "../transfer-storage.js";

const router = new Hono();
router.use("*", bodyLimit({ maxSize: 128 * 1024 }));

function normalize(input: TransferRequest): TransferRequest {
  if (!input || typeof input !== "object") throw new TransferError("invalid_upload");
  const { purpose, spaceId } = input;
  if (purpose === "space_upload") {
    if (!requireValidId(spaceId) || !isUuid(input.uploadId) || typeof input.entryId !== "string")
      throw new TransferError("invalid_upload");
    return {
      purpose,
      spaceId,
      uploadId: input.uploadId,
      entryId: input.entryId,
    };
  }
  if (purpose !== "chat_attachment" && purpose !== "generation_input" && purpose !== "app_source")
    throw new TransferError("invalid_upload_purpose");
  const { sessionId, file } = input;
  if (purpose === "app_source" && (!spaceId || !requireValidId(spaceId) || !sessionId || !isUuid(sessionId)))
    throw new TransferError("invalid_app_source");
  assertPublicAssetUploadFile({ purpose, file });
  return {
    purpose,
    ...(purpose === "app_source" ? { spaceId, sessionId } : {}),
    stage: input.stage === true,
    file: { size: file.size, mimeType: file.mimeType, filename: file.filename },
  };
}

async function create(user: string, id: string, request: TransferRequest): Promise<Transfer> {
  if (request.purpose === "space_upload") {
    const manifest = await getSpaceUploadManifest(request.spaceId, request.uploadId);
    const entry = manifest?.entries.find((e) => e.id === request.entryId && e.transferId === id);
    if (manifest?.userId !== user || !entry?.objectKey) throw new TransferError("upload_not_found", 404);
    return {
      id,
      request,
      key: entry.objectKey,
      size: entry.size,
      contentType: entry.mimeType ?? "application/octet-stream",
    };
  }
  const { purpose, file, spaceId, sessionId } = request;
  const metadata = assetUploadMetadata(purpose, file);
  const key = buildPublicAssetObjectKey({
    purpose,
    spaceId,
    sessionId,
    userUuid: user,
    filename: file.filename,
    mimeType: metadata.contentType,
  });
  buildChatAttachmentPublicUrl(key);
  await consumeUploadQuota(redis, user, {
    entryCount: 1,
    totalBytes: file.size,
    reservation: id,
  });
  return { id, request, size: file.size, key, ...metadata };
}

router.on(["POST", "DELETE"], ["/:id", "/:id/:action"], async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const id = c.req.param("id");
  if (!id || !isUuid(id)) return c.json({ message: "invalid upload id" }, 400);
  const action = c.req.param("action") ?? "start";
  const owner = user.uuid;
  const authorize = async (request: TransferRequest) => {
    const permission = request.purpose === "space_upload" ? "file.edit" : request.purpose === "app_source" ? "app.manage" : null;
    if (permission && (!request.spaceId || !(await hasPermission(user, permission, { spaceId: request.spaceId }))))
      throw new TransferError("upload_forbidden", 403);
  };
  try {
    await limitTransferRequests(owner);
    if (c.req.method === "DELETE") {
      if (action !== "start") return c.notFound();
      await withTransfer(owner, id, async (current, save) => {
        if (current?.result) return;
        if (current && (await abortTransfer(current)) && current.request.purpose !== "space_upload") {
          await releaseUploadReservation(redis, owner, id, current.size);
        }
        await save(null);
      });
      return c.body(null, 204);
    }
    const body = await c.req.json().catch(() => null);
    if (action === "parts") {
      const current = await getTransfer(owner, id);
      if (!current) throw new TransferError("upload_expired", 410);
      await authorize(current.request);
      return c.json({ requests: signParts(current, body?.numbers) });
    }
    if (action === "complete") {
      return c.json(
        await withTransfer(owner, id, async (current, save) => {
          if (!current) throw new TransferError("upload_expired", 410);
          await authorize(current.request);
          if (!current.result) {
            current.result = await completeTransfer(current, body?.parts as TransferPart[]);
            await save(current);
          }
          return current.result;
        }),
      );
    }
    if (action !== "start") return c.notFound();
    const request = normalize(body);
    await authorize(request);
    return c.json(
      await withTransfer(owner, id, async (current, save) => {
        if (current && JSON.stringify(current.request) !== JSON.stringify(request)) throw new TransferError("upload_conflict", 409);
        const t = current ?? (await create(owner, id, request));
        if (!current) {
          if (request.purpose === "space_upload" || request.stage || t.size > TRANSFER_MULTIPART_THRESHOLD) {
            await initiateMultipart(t, TRANSFER_PART_BYTES);
          }
          await save(t);
        }
        const plan = await resumeTransfer(t, !current);
        if (plan.mode === "complete" && !t.result) {
          t.result = plan.result;
          await save(t);
        }
        return plan;
      }),
    );
  } catch (error) {
    if (error instanceof UploadRateLimitError) return uploadRateLimitedResponse(c, error);
    if (error instanceof PublicAssetValidationError)
      return c.json({ code: error.code, message: error.message }, error.code ? 413 : 400);
    if (error instanceof TransferError) {
      if (error.code === "upload_cancelled" && c.req.method === "DELETE") return c.body(null, 204);
      return c.json({ code: error.code, message: error.message }, error.status as never);
    }
    console.error("[uploads] Transfer failed", {
      id,
      action,
      name: (error as Error)?.name,
    });
    return c.json({ code: "upload_storage_error", message: "upload storage unavailable" }, 503);
  }
});

export default router;
