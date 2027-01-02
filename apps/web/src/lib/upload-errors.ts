import {
	UPLOAD_ERROR_FILE_TOO_LARGE,
	UPLOAD_ERROR_RATE_LIMITED,
	UPLOAD_MAX_FILE_BYTES,
} from "@cohub/protocol";
import { formatByteLimit } from "#lib/format-bytes.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

export const uploadFileLimitLabel = () =>
	formatByteLimit(UPLOAD_MAX_FILE_BYTES);

export const exceedsUploadFileLimit = (file: Blob) =>
	file.size > UPLOAD_MAX_FILE_BYTES;

/** The structured fields an SDK `HttpError` carries from an api rejection. */
type CodedError = {
	code?: unknown;
	retryAfterSeconds?: number;
	body?: { retryAfterSeconds?: unknown };
};

function retryAfterMinutes(error: CodedError) {
	const seconds = error.retryAfterSeconds ?? error.body?.retryAfterSeconds;
	return typeof seconds === "number" && seconds > 0
		? Math.ceil(seconds / 60)
		: null;
}

/**
 * Localized reason for a failed upload, or null when nothing is more specific
 * than "upload failed". Server messages stay English and are never shown here.
 */
export function describeUploadError(
	error: unknown,
	locale: Locale,
): string | null {
	if (typeof error !== "object" || error === null) return null;
	const coded = error as CodedError;
	if (coded.code === "upload_timeout" || coded.code === "upload_network_error")
		return m.upload_error_network({}, { locale });
	if (coded.code === "upload_conflict")
		return m.upload_error_conflict({}, { locale });
	if (coded.code === "sandbox_unsupported")
		return m.upload_error_sandbox_upgrade({}, { locale });
	if (coded.code === "upload_source_changed")
		return m.upload_error_source_changed({}, { locale });
	if (coded.code === "upload_expired" || coded.code === "upload_cancelled")
		return m.upload_error_expired({}, { locale });
	if (coded.code === UPLOAD_ERROR_FILE_TOO_LARGE)
		return m.upload_error_file_too_large(
			{ limit: uploadFileLimitLabel() },
			{ locale },
		);
	if (coded.code === UPLOAD_ERROR_RATE_LIMITED) {
		const minutes = retryAfterMinutes(coded);
		return minutes
			? m.upload_error_rate_limited({ minutes }, { locale })
			: m.upload_error_rate_limited_soon({}, { locale });
	}
	return null;
}
