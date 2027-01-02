import { uploadPool } from "../uploads/transport.js";
import type { HttpTransport } from "../transport.js";

export type PublicAssetPurpose =
  | "user_avatar"
  | "space_avatar"
  | "space_like_sticker"
  | "chat_attachment"
  | "app_source"
  | "generation_input"
  | "board_preview";
export type PublicAssetUploadProtocol = "presigned_put_v1";
/** Preprocessed chat images. General chat files and avatars may use any mime string. */
export type PublicAssetMimeType = "image/webp" | "image/jpeg";

export type CreatePublicAssetUploadInput = {
  purpose: PublicAssetPurpose;
  uploadProtocol: PublicAssetUploadProtocol;
  spaceId?: string;
  sessionId?: string;
  key?: string;
  file: {
    size: number;
    mimeType: string;
    filename?: string;
  };
};

type PublicAssetUploadBase = {
  purpose: PublicAssetPurpose;
  objectKey: string;
  publicUrl: string;
  uploadUrl: string;
  uploadMethod: "PUT";
  uploadHeaders?: Record<string, string>;
};

export type CreatePublicAssetUploadResponse = {
  expiresAt: string;
  asset: PublicAssetUploadBase;
};

export type StoredPublicAssetResponse = {
  stored: true;
  asset: Pick<PublicAssetUploadBase, "purpose" | "objectKey" | "publicUrl">;
};

export type UploadBoardPreviewInput = {
  key: string;
  file: Blob;
  signal?: AbortSignal;
};

export type UploadPublicAssetInput = {
  purpose: PublicAssetPurpose;
  spaceId?: string;
  sessionId?: string;
  file: Blob;
  mimeType: string;
  filename?: string;
  onProgress?: (progress: PublicAssetUploadProgress) => void;
  signal?: AbortSignal;
};

export type PublicAssetUploadProgress = {
  loadedBytes: number;
  totalBytes: number;
  ratio: number;
};

export type UploadAppSourceInput = UploadChatAttachmentInput;

export type UploadChatAttachmentInput = {
  /** Optional association only; upload is user-scoped. */
  spaceId?: string;
  /** Optional association only; upload is user-scoped. */
  sessionId?: string;
  file: Blob;
  mimeType: string;
  filename?: string;
  onProgress?: (progress: PublicAssetUploadProgress) => void;
  signal?: AbortSignal;
};

/**
 * A local generation input: an image, video or audio file, or a GLB, glTF, OBJ, FBX or STL model whose `filename`
 * ends with the format's extension. Same shape as a chat attachment.
 */
export type UploadGenerationInputInput = UploadChatAttachmentInput;

/** @deprecated Prefer UploadChatAttachmentInput — images are a special case of chat attachments. */
export type UploadChatImageAttachmentInput = UploadChatAttachmentInput & {
  mimeType: PublicAssetMimeType;
};

function createAbortError() {
  if (typeof DOMException === "function") return new DOMException("The operation was aborted.", "AbortError");
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

export class PublicAssetsApi {
  constructor(private readonly transport: HttpTransport) {}

  createUpload(input: CreatePublicAssetUploadInput, options: { signal?: AbortSignal } = {}) {
    return this.transport.request<CreatePublicAssetUploadResponse>("/api/public-assets/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: options.signal,
    });
  }

  async upload(input: UploadPublicAssetInput) {
    if (input.signal?.aborted) throw createAbortError();
    const plan = await this.createUpload({
      purpose: input.purpose,
      uploadProtocol: "presigned_put_v1",
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      file: {
        size: input.file.size,
        mimeType: input.mimeType,
        filename: input.filename,
      },
    }, { signal: input.signal });
    if (input.signal?.aborted) throw createAbortError();
    let last = 0;
    await uploadPool(this.transport).put({
      url: plan.asset.uploadUrl, headers: plan.asset.uploadHeaders, body: input.file, signal: input.signal,
      onProgress: input.onProgress && (bytes => {
        if (bytes <= last) return;
        last = bytes;
        try { input.onProgress?.({ loadedBytes: bytes, totalBytes: input.file.size, ratio: bytes / input.file.size }); }
        catch { /* A listener must not interrupt a transfer. */ }
      }),
    });
    return plan.asset;
  }

  /** Durable public upload for any chat attachment (image or file). No space required. */
  uploadAppSource(input: UploadAppSourceInput) {
    return this.upload({
      purpose: "app_source",
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      file: input.file,
      mimeType: input.mimeType,
      filename: input.filename,
      onProgress: input.onProgress,
      signal: input.signal,
    });
  }

  uploadChatAttachment(input: UploadChatAttachmentInput) {
    return this.upload({
      purpose: "chat_attachment",
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      file: input.file,
      mimeType: input.mimeType,
      filename: input.filename,
      onProgress: input.onProgress,
      signal: input.signal,
    });
  }

  /** Durable, unlisted URL for a local generation input (image, video, audio, or 3D model named with its extension). */
  uploadGenerationInput(input: UploadGenerationInputInput) {
    return this.upload({ ...input, purpose: "generation_input" });
  }

  async uploadBoardPreview(input: UploadBoardPreviewInput): Promise<StoredPublicAssetResponse["asset"]> {
    const plan = await this.transport.request<CreatePublicAssetUploadResponse | StoredPublicAssetResponse>("/api/public-assets/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        purpose: "board_preview",
        uploadProtocol: "presigned_put_v1",
        key: input.key,
        file: { size: input.file.size, mimeType: "image/webp" },
      } satisfies CreatePublicAssetUploadInput),
      signal: input.signal,
    });
    if ("stored" in plan) return plan.asset;
    await uploadPool(this.transport).put({ url: plan.asset.uploadUrl, headers: plan.asset.uploadHeaders, body: input.file, signal: input.signal });
    const { purpose, objectKey, publicUrl } = plan.asset;
    return { purpose, objectKey, publicUrl };
  }

  uploadBoardModelCover = async ({ key, image, signal }: { key: string; image: Blob; signal: AbortSignal }): Promise<string> =>
    (await this.uploadBoardPreview({ key, file: image, signal })).publicUrl;

  /** Preprocessed chat image (webp/jpeg). Same durable path as uploadChatAttachment. */
  uploadChatImageAttachment(input: UploadChatImageAttachmentInput) {
    return this.uploadChatAttachment(input);
  }
}
