import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
  type Part,
} from "@aws-sdk/client-s3";
import {
  TRANSFER_SIGN_WINDOW,
  type TransferPart,
  type TransferPlan,
  type TransferReceipt,
  type TransferRequest,
} from "@cohub/protocol";
import { createPresignedPutObjectUrl } from "./object-presign.js";
import { buildChatAttachmentPublicUrl, requireStorage } from "./user-upload-storage.js";

export type Transfer = {
  id: string;
  request: TransferRequest;
  key: string;
  size: number;
  contentType: string;
  cacheControl?: string;
  contentDisposition?: string;
  multipart?: { id: string; partSize: number };
  result?: TransferReceipt;
};

export class TransferError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code.replaceAll("_", " "));
  }
}

const storageFor = (t: Transfer) => requireStorage(t.request.purpose === "space_upload" ? "space_upload" : "chat_attachment");
const object = (t: Transfer) => ({ Bucket: storageFor(t).bucket, Key: t.key });
let client: S3Client | undefined;
function s3(t: Transfer) {
  const { region, endpoint, accessKeyId, secretAccessKey } = storageFor(t);
  client ??= new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 25_000,
      throwOnRequestTimeout: true,
    },
  });
  return client;
}

export async function initiateMultipart(t: Transfer, partSize: number) {
  const { UploadId } = await s3(t).send(
    new CreateMultipartUploadCommand({
      ...object(t),
      ContentType: t.contentType,
      ContentDisposition: t.contentDisposition,
      CacheControl: t.cacheControl,
    }),
  );
  if (!UploadId) throw new TransferError("upload_storage_error", 502);
  t.multipart = { id: UploadId, partSize };
}

function multipartOf(t: Transfer) {
  if (!t.multipart) throw new TransferError("invalid_upload_parts");
  return t.multipart;
}
const partCount = (t: Transfer) => Math.ceil(t.size / multipartOf(t).partSize);
function lengthOf(t: Transfer, number: number) {
  const { partSize } = multipartOf(t);
  return Math.min(partSize, t.size - (number - 1) * partSize);
}

export function signParts(t: Transfer, numbers: number[]) {
  const multipart = t.multipart;
  if (t.result || !multipart || !Array.isArray(numbers) || !numbers.length || numbers.length > TRANSFER_SIGN_WINDOW) {
    throw new TransferError("invalid_upload_parts");
  }
  return numbers.map((number) => {
    if (!Number.isSafeInteger(number) || number < 1 || number > partCount(t)) throw new TransferError("invalid_upload_part");
    const signed = createPresignedPutObjectUrl(storageFor(t), t.key, null, null, null, {
      part: { uploadId: multipart.id, partNumber: number },
      contentLength: lengthOf(t, number),
    });
    return { ...signed, number };
  });
}

// ListParts is authoritative; an ETag is opaque, not a content hash. At 2 GiB / 8 MiB one page suffices.
export function validateParts(t: Transfer, stored: Part[], expected?: TransferPart[]): TransferPart[] {
  const count = partCount(t);
  if (expected && (!Array.isArray(expected) || expected.length !== count || stored.length !== count)) {
    throw new TransferError("upload_incomplete", 409);
  }
  return stored.map(({ PartNumber: number, ETag: etag, Size }, index) => {
    if (!number || !etag || number > count || number < 1 || Size !== lengthOf(t, number)) {
      throw new TransferError("upload_size_mismatch", 422);
    }
    if (expected && (number !== index + 1 || expected[index]?.number !== number || expected[index]?.etag !== etag)) {
      throw new TransferError("upload_part_changed", 409);
    }
    return { number, etag };
  });
}

async function listParts(t: Transfer, expected?: TransferPart[]) {
  const response = await s3(t).send(new ListPartsCommand({ ...object(t), UploadId: multipartOf(t).id }));
  if (response.IsTruncated) throw new TransferError("invalid_upload_parts");
  return validateParts(t, response.Parts ?? [], expected);
}

function receipt(t: Transfer): TransferReceipt {
  const purpose = t.request.purpose;
  return purpose === "space_upload"
    ? { transferId: t.id, purpose }
    : {
        transferId: t.id,
        purpose,
        objectKey: t.key,
        publicUrl: buildChatAttachmentPublicUrl(t.key),
      };
}

const missing = (error: unknown) => (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;

// Each session owns a unique immutable key. HEAD reconciles lost PUT/Complete responses.
async function probe(t: Transfer) {
  try {
    const head = await s3(t).send(new HeadObjectCommand(object(t)));
    if (head.ContentLength !== t.size) throw new TransferError("upload_size_mismatch", 422);
    return receipt(t);
  } catch (error) {
    if (!missing(error)) throw error;
    return null;
  }
}

export async function resumeTransfer(t: Transfer, fresh: boolean): Promise<TransferPlan> {
  if (t.result) return { mode: "complete", result: t.result };
  if (!t.multipart) {
    const result = !fresh && (await probe(t));
    if (result) return { mode: "complete", result };
    return {
      mode: "single",
      request: createPresignedPutObjectUrl(storageFor(t), t.key, t.contentType, t.cacheControl, t.contentDisposition, {
        contentLength: t.size,
      }),
    };
  }
  const parts = fresh
    ? []
    : await listParts(t).catch((error) => {
        if (!missing(error)) throw error;
        return null;
      });
  if (!parts) {
    const result = await probe(t);
    if (!result) throw new TransferError("upload_expired", 410);
    return { mode: "complete", result };
  }
  const have = new Set(parts.map((p) => p.number));
  const next = Array.from({ length: partCount(t) }, (_, i) => i + 1)
    .filter((n) => !have.has(n))
    .slice(0, TRANSFER_SIGN_WINDOW);
  return {
    mode: "multipart",
    partSize: t.multipart.partSize,
    parts,
    requests: next.length ? signParts(t, next) : [],
  };
}

export async function completeTransfer(t: Transfer, parts: TransferPart[]): Promise<TransferReceipt> {
  if (t.result) return t.result;
  if (t.multipart) {
    if (!Array.isArray(parts)) throw new TransferError("invalid_upload_parts");
    try {
      const verified = await listParts(t, parts);
      await s3(t).send(
        new CompleteMultipartUploadCommand({
          ...object(t),
          UploadId: t.multipart.id,
          MultipartUpload: {
            Parts: verified.map((p) => ({
              PartNumber: p.number,
              ETag: p.etag,
            })),
          },
        }),
      );
      return receipt(t);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
  const result = await probe(t);
  if (!result) throw new TransferError("upload_incomplete", 409);
  return result;
}

export async function abortTransfer(t: Transfer) {
  if (!t.multipart || t.result) return false;
  try {
    await s3(t).send(
      new AbortMultipartUploadCommand({
        ...object(t),
        UploadId: t.multipart.id,
      }),
    );
    return true;
  } catch (error) {
    if (!missing(error)) throw error;
    return false;
  }
}
