/** Versioned wire contract. Upload credentials are never part of a completed resource. */
export type TransferPurpose = "chat_attachment" | "generation_input" | "app_source";
export type TransferRequest =
  | {
      file: { size: number; mimeType: string; filename?: string };
      spaceId?: string;
      sessionId?: string;
      purpose: TransferPurpose;
      stage?: boolean;
    }
  | {
      purpose: "space_upload";
      spaceId: string;
      uploadId: string;
      entryId: string;
    };

export type TransferAsset = {
  transferId: string;
  purpose: TransferPurpose;
  objectKey: string;
  publicUrl: string;
};
export type TransferReceipt = TransferAsset | { transferId: string; purpose: "space_upload" };
export type TransferPart = { number: number; etag: string };
export type SignedUpload = {
  uploadUrl: string;
  headers?: Record<string, string>;
  expiresAt: string;
};
export type SignedPart = SignedUpload & { number: number };
export type TransferPlan =
  | { mode: "complete"; result: TransferReceipt }
  | { mode: "single"; request: SignedUpload }
  | {
      mode: "multipart";
      partSize: number;
      parts: TransferPart[];
      requests: SignedPart[];
    };

export const TRANSFER_MULTIPART_THRESHOLD = 32 * 1024 * 1024;
export const TRANSFER_PART_BYTES = 8 * 1024 * 1024;
export const TRANSFER_SIGN_WINDOW = 12;
export const TRANSFER_TTL_SECONDS = 24 * 60 * 60;
