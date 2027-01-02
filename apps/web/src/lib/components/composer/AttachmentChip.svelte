<script lang="ts">
import type { UploadSnapshot } from "@neta-art/cohub";
import { Pause, Play, RotateCw, ScrollText, X } from "lucide-svelte";
import UploadProgress from "#lib/components/UploadProgress.svelte";
import type {
	ComposerAttachment,
	ComposerImageAttachment,
} from "#lib/composer-attachments.ts";
import { formatBytes } from "#lib/format-bytes.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { describeUploadError } from "#lib/upload-errors.ts";

const {
	item,
	importing,
	sending,
	onpreview,
	onremove,
	onuse,
}: {
	item: ComposerAttachment;
	importing: boolean;
	sending: boolean;
	onpreview: (image: ComposerImageAttachment) => void;
	onremove?: (id: string) => void;
	onuse?: (id: string) => void;
} = $props();
const locale = $derived(getLocale());
const task = $derived(item.kind !== "text" ? item.upload : undefined);
let snapshot = $state.raw<UploadSnapshot>();
$effect(() => {
	snapshot = undefined;
	return task?.subscribe((next) => {
		snapshot = next;
	});
});
const phase = $derived(
	item.kind === "text"
		? null
		: importing
			? "importing"
			: (snapshot?.phase ?? item.status),
);
const failed = $derived(phase === "failed");
const name = $derived(item.kind === "file" ? item.relativePath : item.name);
const extension = $derived(name.match(/\.[\p{L}\d]{1,8}$/u)?.[0] ?? "");
const status = $derived.by(() => {
	const opts = { locale };
	switch (phase) {
		case "preparing":
		case "queued":
			return m.common_preparing({}, opts);
		case "uploading": {
			if (!snapshot?.loadedBytes) return m.attach_status_staging({}, opts);
			if (snapshot.loadedBytes === snapshot.totalBytes)
				return m.attach_status_confirming({}, opts);
			const loaded = formatBytes(snapshot.loadedBytes);
			const total = formatBytes(item.size);
			const rate = snapshot.speed ? ` · ${formatBytes(snapshot.speed)}/s` : "";
			return `${loaded} / ${total}${rate}`;
		}
		case "offline":
			return m.attach_status_offline({}, opts);
		case "paused":
			return m.attach_status_paused({}, opts);
		case "stalled":
			return m.attach_status_checking({}, opts);
		case "retrying":
			return m.attach_status_retrying({}, opts);
		case "committing":
			return m.attach_status_confirming({}, opts);
		case "importing":
			return m.attach_status_importing({}, opts);
		case "failed":
			return (
				describeUploadError(snapshot?.error, locale) ??
				m.attach_status_failed({}, opts)
			);
		default:
			return `${formatBytes(item.size)} · ${item.kind === "text" ? m.attach_text({}, opts) : m.attach_status_ready({}, opts)}`;
	}
});
const action = $derived.by(() => {
	if (!task || onuse || sending) return;
	if (failed) {
		if (
			snapshot?.error?.code === "upload_source_changed" ||
			snapshot?.error?.status === 410
		)
			return;
		return {
			icon: RotateCw,
			label: m.upload_retry({}, { locale }),
			run: task.retry,
		};
	}
	if (phase === "paused")
		return {
			icon: Play,
			label: m.attach_resume({}, { locale }),
			run: task.resume,
		};
	if (phase === "uploading" || phase === "stalled" || phase === "retrying")
		return {
			icon: Pause,
			label: m.attach_pause({}, { locale }),
			run: task.pause,
		};
});
const busy = $derived(
	phase &&
		!["staged", "completed", "ready", "failed", "cancelled"].includes(phase),
);
const progress = $derived.by(() => {
	if (phase === "importing" || phase === "committing") return null;
	if (phase === "offline" || phase === "paused" || phase === "stalled")
		return (snapshot?.ratio ?? 0) * 100;
	return snapshot?.loadedBytes ? snapshot.ratio * 100 : null;
});
</script>

<div class="group relative h-20 max-w-full shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-bg-content transition-colors hover:border-border-strong {item.kind === 'image' ? 'w-20' : 'flex w-52 flex-col justify-center gap-1 px-3'}">
	{#if item.kind === "image"}
		<button type="button" class="h-full w-full cursor-zoom-in p-0" onclick={() => item.kind === "image" && onpreview(item)} title={status} aria-label={m.composer_preview_named_image({ name }, { locale })}>
			<img src={item.previewUrl} alt={name} class="h-full w-full object-contain" />
		</button>
		{#if failed || phase === 'offline' || phase === 'paused' || phase === 'importing'}
			<span class="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-bg-elevated/95 p-1 text-center text-[10px] text-text-primary" role="status">{failed ? m.attach_status_failed({}, { locale }) : status}</span>
		{/if}
	{:else}
		<div class="flex pr-12 text-[12px] font-medium leading-5 text-text-primary" title={name}><span class="truncate">{name.slice(0, name.length - extension.length)}</span><span class="shrink-0">{extension}</span></div>
		<div class="{failed ? 'line-clamp-2' : 'truncate'} text-[11px] leading-4 tabular-nums {failed ? 'text-error-soft' : 'text-text-secondary'}" title={status} aria-live={phase === 'uploading' ? 'off' : 'polite'}>{status}</div>
	{/if}
	<div class="absolute top-1 right-1 flex gap-0.5">
		{#if onuse}
			<button class="control" type="button" onclick={() => onuse?.(item.id)} title={m.system_prompt_use({}, { locale })} aria-label={m.system_prompt_use({}, { locale })}><ScrollText size={14} /></button>
		{:else if action}
			<button class="control" type="button" title={action.label} aria-label={`${action.label}: ${name}`} onclick={action.run}><action.icon size={14} /></button>
		{/if}
		{#if onremove}
			<button class="control" type="button" onclick={() => onremove?.(item.id)} title={m.composer_remove_attachment({}, { locale })} aria-label={`${m.composer_remove_attachment({}, { locale })}: ${name}`}><X size={14} /></button>
		{/if}
	</div>
	{#if busy}
		<UploadProgress class="absolute inset-x-0 bottom-0" value={progress} label={`${name}: ${status}`} />
	{/if}
</div>

<style>
	.control {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		cursor: pointer;
		background: var(--bg-elevated);
		color: var(--text-secondary);
	}
	@media (hover: hover) {
		.control:hover { background: var(--bg-hover-strong); color: var(--text-primary); }
	}
</style>
