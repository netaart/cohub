import {
	type ComposerAttachment,
	type ComposerFileAttachment,
	createComposerAttachmentId,
	isComposerImageFile,
	isSupportedComposerAttachmentFile,
	isSupportedComposerImageFile,
	MAX_COMPOSER_ATTACHMENTS,
	MAX_COMPOSER_TEXT_ATTACHMENT_BYTES,
	readComposerTextAttachment,
} from "#lib/composer-attachments.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { prepareChatImageAttachment } from "#lib/public-asset-images.ts";
import {
	entriesFromFiles,
	type LocalUploadEntry,
} from "#lib/upload-entries.ts";
import {
	exceedsUploadFileLimit,
	uploadFileLimitLabel,
} from "#lib/upload-errors.ts";

export function releaseComposerAttachment(attachment: ComposerAttachment) {
	if (attachment.kind !== "text") attachment.upload?.cancel();
	if (attachment.kind === "image") URL.revokeObjectURL(attachment.previewUrl);
}

function rejectionNotices(
	tooLarge: LocalUploadEntry[],
	empty: LocalUploadEntry[],
	locale: Locale,
) {
	const limit = uploadFileLimitLabel();
	const notices: string[] = [];
	if (tooLarge.length === 1)
		notices.push(
			m.attach_rejected_too_large_one(
				{ name: tooLarge[0].file.name, limit },
				{ locale },
			),
		);
	else if (tooLarge.length > 1)
		notices.push(
			m.attach_rejected_too_large_many(
				{ count: tooLarge.length, limit },
				{ locale },
			),
		);
	if (empty.length === 1)
		notices.push(
			m.attach_rejected_empty_one({ name: empty[0].file.name }, { locale }),
		);
	else if (empty.length > 1)
		notices.push(
			m.attach_rejected_empty_many({ count: empty.length }, { locale }),
		);
	return notices;
}

type AttachmentDraft = { items: ComposerAttachment[] };
const parked = new Map<
	string,
	{ draft: AttachmentDraft; timer: ReturnType<typeof setTimeout> }
>();

function discard(draft: AttachmentDraft) {
	for (const item of draft.items) releaseComposerAttachment(item);
	draft.items = [];
}

function takeParked(key: string) {
	const saved = parked.get(key);
	if (!saved) return;
	clearTimeout(saved.timer);
	parked.delete(key);
	return saved.draft;
}

function parkDraft(key: string, draft: AttachmentDraft) {
	const stale = takeParked(key);
	if (stale && stale !== draft) discard(stale);
	if (!draft.items.length) return;
	const timer = setTimeout(
		() => {
			if (parked.get(key)?.draft !== draft) return;
			parked.delete(key);
			discard(draft);
		},
		24 * 60 * 60 * 1000,
	);
	parked.set(key, { draft, timer });
}

export function createSessionComposerController() {
	let input = $state("");
	let draft = $state<AttachmentDraft>({ items: [] });
	let scope: string | null = null;
	let sending = $state(false);
	let aborting = $state(false);
	let error = $state("");
	let errorCode = $state<string | null>(null);
	let errorHref = $state<string | null>(null);

	function clearError() {
		error = "";
		errorCode = null;
		errorHref = null;
	}

	function setError(
		message: string,
		code: string | null = null,
		href: string | null = null,
	) {
		error = message;
		errorCode = code;
		errorHref = href;
	}

	function switchDraft(key: string | null, carry = false) {
		if (scope === key) return;
		const saved = key ? takeParked(key) : undefined;
		if (carry) {
			if (saved && saved !== draft) discard(saved);
		} else {
			if (scope) parkDraft(scope, draft);
			draft = saved ?? { items: [] };
			clearError();
		}
		scope = key;
	}

	function setAttachments(next: ComposerAttachment[]) {
		draft.items = next;
	}

	function clearDraft() {
		input = "";
		draft.items = [];
	}

	function restoreDraft(
		nextInput: string,
		nextAttachments: ComposerAttachment[],
	) {
		input = nextInput;
		draft.items = nextAttachments;
	}

	async function handlePickAttachments(
		files: FileList | File[] | LocalUploadEntry[] | null,
		uploadedUrl?: string,
	): Promise<ComposerAttachment[]> {
		if (!files) return [];
		const locale = getLocale();
		let pickedEntries: LocalUploadEntry[];
		try {
			pickedEntries =
				Array.isArray(files) &&
				files.every((item) => "file" in item && "relativePath" in item)
					? (files as LocalUploadEntry[])
					: entriesFromFiles(Array.from(files as FileList | File[]));
		} catch {
			setError(m.attach_invalid_path({}, { locale }));
			return [];
		}
		if (pickedEntries.length === 0) return [];

		// Reject files that can never upload before they take an attachment slot.
		const tooLarge = pickedEntries.filter((entry) =>
			exceedsUploadFileLimit(entry.file),
		);
		const empty = pickedEntries.filter((entry) => entry.file.size === 0);
		const attachable = pickedEntries.filter(
			(entry) => entry.file.size > 0 && !exceedsUploadFileLimit(entry.file),
		);
		const notices = rejectionNotices(tooLarge, empty, locale);

		const remainingSlots = MAX_COMPOSER_ATTACHMENTS - draft.items.length;
		if (attachable.length > 0 && remainingSlots <= 0) {
			notices.unshift(
				m.attach_limit_reached({ max: MAX_COMPOSER_ATTACHMENTS }, { locale }),
			);
		} else if (attachable.length > remainingSlots) {
			notices.unshift(
				remainingSlots === 1
					? m.attach_partial_one({ max: MAX_COMPOSER_ATTACHMENTS }, { locale })
					: m.attach_partial_many(
							{ max: MAX_COMPOSER_ATTACHMENTS, count: remainingSlots },
							{ locale },
						),
			);
		}
		if (notices.length > 0) setError(notices.join(" "));
		else clearError();

		const acceptedEntries = attachable.slice(0, Math.max(0, remainingSlots));
		if (acceptedEntries.length === 0) return [];

		const origin = draft;
		const placeholders = acceptedEntries.map(
			({ file, relativePath }): ComposerFileAttachment => ({
				kind: "file",
				id: createComposerAttachmentId(file),
				name: file.name,
				relativePath,
				mediaType: file.type || null,
				file,
				size: file.size,
				status:
					isSupportedComposerAttachmentFile(file) &&
					(isSupportedComposerImageFile(file) ||
						file.size <= MAX_COMPOSER_TEXT_ATTACHMENT_BYTES)
						? "preparing"
						: "ready",
			}),
		);
		origin.items.push(...placeholders);
		for (const placeholder of placeholders) {
			if (
				placeholder.status !== "preparing" ||
				!origin.items.some((item) => item.id === placeholder.id)
			)
				continue;
			const { file, id } = placeholder;
			let result: ComposerAttachment;
			try {
				if (isComposerImageFile(file)) {
					const image = await prepareChatImageAttachment(file);
					result = {
						...image,
						kind: "image",
						id,
						status: "ready",
						uploadedUrl,
					};
				} else result = { ...(await readComposerTextAttachment(file)), id };
			} catch {
				if (!isComposerImageFile(file)) {
					origin.items = origin.items.filter((item) => item.id !== id);
					if (origin === draft) setError(m.attach_read_failed({}, { locale }));
					continue;
				}
				result = { ...placeholder, status: "ready" };
			}
			const index = origin.items.findIndex((item) => item.id === id);
			if (index === -1) releaseComposerAttachment(result);
			else origin.items[index] = result;
		}
		return origin.items.filter((item) =>
			placeholders.some((p) => p.id === item.id),
		);
	}

	function handleRemoveAttachment(id: string) {
		const removed = draft.items.find((item) => item.id === id);
		if (removed) releaseComposerAttachment(removed);
		draft.items = draft.items.filter((item) => item.id !== id);
	}

	function dispose() {
		if (scope) switchDraft(null);
		else discard(draft);
	}

	return {
		get input() {
			return input;
		},
		set input(value: string) {
			input = value;
		},
		get attachments() {
			return draft.items;
		},
		set attachments(value: ComposerAttachment[]) {
			draft.items = value;
		},
		get sending() {
			return sending;
		},
		set sending(value: boolean) {
			sending = value;
		},
		get aborting() {
			return aborting;
		},
		set aborting(value: boolean) {
			aborting = value;
		},
		get error() {
			return error;
		},
		get errorHref() {
			return errorHref;
		},
		get errorCode() {
			return errorCode;
		},
		clearError,
		setError,
		setAttachments,
		switchDraft,
		clearDraft,
		restoreDraft,
		handlePickAttachments,
		handleRemoveAttachment,
		dispose,
	};
}
