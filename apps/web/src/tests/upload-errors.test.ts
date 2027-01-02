import assert from "node:assert/strict";
import { test } from "node:test";
import {
	UPLOAD_ERROR_FILE_TOO_LARGE,
	UPLOAD_ERROR_RATE_LIMITED,
} from "@cohub/protocol";
import { describeUploadError } from "#lib/upload-errors.ts";

/** Same `code` / `body` shape the SDK's HttpError exposes for api rejections. */
const apiError = (body: Record<string, unknown>) =>
	Object.assign(new Error(String(body.message)), {
		code: body.code ?? null,
		body,
	});

test("upload rejections map to localized hints; other failures stay generic", () => {
	const tooLarge = apiError({
		code: UPLOAD_ERROR_FILE_TOO_LARGE,
		message: "file too large",
	});
	assert.equal(describeUploadError(tooLarge, "en"), "Files can't exceed 2 GB.");
	assert.equal(
		describeUploadError(tooLarge, "zh-CN"),
		"单个文件不能超过 2 GB。",
	);

	const rateLimited = apiError({
		code: UPLOAD_ERROR_RATE_LIMITED,
		message: "too many uploads",
		retryAfterSeconds: 61,
	});
	assert.equal(
		describeUploadError(rateLimited, "zh-CN"),
		"上传过于频繁，请 2 分钟后重试。",
	);
	const noHint = apiError({
		code: UPLOAD_ERROR_RATE_LIMITED,
		message: "too many uploads",
	});
	assert.equal(
		describeUploadError(noHint, "en"),
		"Too many uploads. Try again shortly.",
	);

	assert.equal(
		describeUploadError(apiError({ code: "upload_network_error" }), "en"),
		"Upload interrupted. Check your connection and retry.",
	);
	assert.equal(
		describeUploadError(apiError({ code: "upload_failed" }), "en"),
		null,
	);
	assert.equal(
		describeUploadError(apiError({ message: "space not found" }), "en"),
		null,
	);
	assert.equal(describeUploadError(new Error("boom"), "en"), null);
});
