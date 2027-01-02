import assert from "node:assert/strict";
import { test } from "node:test";
import { type Transfer, validateParts } from "./transfer-storage.js";

test("only complete, correctly sized parts matching the sender's receipts may be committed", () => {
  const transfer: Transfer = {
    id: "test",
    key: "attachment",
    size: 9,
    contentType: "text/plain",
    request: { purpose: "chat_attachment", file: { size: 9, mimeType: "text/plain" } },
    multipart: { id: "upload", partSize: 8 },
  };
  const first = { PartNumber: 1, Size: 8, ETag: "a" };
  const last = { PartNumber: 2, Size: 1, ETag: "b" };
  const expected = [
    { number: 1, etag: "a" },
    { number: 2, etag: "b" },
  ];
  const verify = (parts: (typeof first)[]) => validateParts(transfer, parts, expected);
  assert.deepEqual(verify([first, last]), expected);
  assert.throws(() => verify([first]), { code: "upload_incomplete" });
  assert.throws(() => verify([first, { ...last, ETag: "changed" }]), { code: "upload_part_changed" });
  assert.throws(() => verify([first, { ...last, Size: 2 }]), { code: "upload_size_mismatch" });
});
