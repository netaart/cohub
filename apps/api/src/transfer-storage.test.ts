import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { config } from "./config.js";
import { signParts, validateParts, type Transfer } from "./transfer-storage.js";

const original = { ...config };
before(() =>
  Object.assign(config, {
    userUploadS3Endpoint: "https://account.r2.cloudflarestorage.com",
    userUploadS3AccessKeyId: "test-id",
    userUploadS3SecretAccessKey: "test-secret",
    chatAttachmentS3Bucket: "test-uploads",
  }),
);
after(() => {
  Object.assign(config, original);
});

const transfer: Transfer = {
  id: "test",
  request: {
    purpose: "chat_attachment",
    file: { size: 9, mimeType: "text/plain" },
  },
  key: "chat-attachments/user/test",
  size: 9,
  contentType: "text/plain",
  multipart: { id: "opaque+/=", partSize: 8 },
};

test("part URLs bind the upload, number and exact byte range including the final short part", () => {
  const signed = signParts(transfer, [1, 2]);
  const url = new URL(signed[1]?.uploadUrl ?? "");
  assert.equal(url.searchParams.get("uploadId"), "opaque+/=");
  assert.equal(url.searchParams.get("partNumber"), "2");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-length;host");
  assert.deepEqual(
    signed.map((p) => p.headers?.["content-length"]),
    ["8", "1"],
  );
  for (const invalid of [[0], [3], [1.5], Array(500).fill(1)]) assert.throws(() => signParts(transfer, invalid));
});

test("only complete, correctly sized storage parts matching the sender's ordered receipts may be committed", () => {
  const stored = [
    { PartNumber: 1, Size: 8, ETag: "a" },
    { PartNumber: 2, Size: 1, ETag: "b" },
  ] as const;
  const expected = [
    { number: 1, etag: "a" },
    { number: 2, etag: "b" },
  ] as const;
  assert.deepEqual(validateParts(transfer, [...stored], [...expected]), expected);
  assert.throws(() => validateParts(transfer, stored.slice(1), [...expected]), {
    code: "upload_incomplete",
  });
  assert.throws(() => validateParts(transfer, [...stored], [...expected].reverse()), { code: "upload_part_changed" });
  assert.throws(() => validateParts(transfer, [...stored], [expected[0], { number: 2, etag: "other" }]), {
    code: "upload_part_changed",
  });
  assert.throws(() => validateParts(transfer, [stored[0], { ...stored[1], Size: 2 }], [...expected]), {
    code: "upload_size_mismatch",
  });
});
