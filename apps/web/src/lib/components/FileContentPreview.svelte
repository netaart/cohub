<script lang="ts">
import type { AppRecord } from "@neta-art/cohub";
import { type Snippet, untrack } from "svelte";
import AudioPlayer from "#lib/components/AudioPlayer.svelte";
import ImageViewer from "#lib/components/ImageViewer.svelte";
import MarkdownView from "#lib/components/MarkdownView.svelte";
import VideoPlayer from "#lib/components/VideoPlayer.svelte";
import type { PreviewCaptureTarget } from "#lib/features/preview-mark/index.ts";
import { filePreviewModel } from "#lib/file-preview-model.ts";
import { formatBytes } from "#lib/format-bytes.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { createLazyModuleLoader, pending } from "#lib/lazy-module.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import { fileModelSource } from "#lib/model3d/file-source.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	currentFileUrl,
	type FileView,
	fileContentKey,
} from "#lib/space-file-text.ts";
import {
	type ResolveWorkspaceAsset,
	workspaceStream,
} from "#lib/workspace-assets.ts";
import type {
	WorkspaceFileLinkTarget,
	WorkspaceFilePosition,
} from "#lib/workspace-file-links.ts";

const loadCodeEditor = createLazyModuleLoader(() =>
	import.meta.env.SSR ? pending() : import("#lib/components/CodeEditor.svelte"),
);
const loadRenderedPreview = createLazyModuleLoader(() =>
	import.meta.env.SSR
		? pending()
		: import("#lib/components/RenderedFilePreview.svelte"),
);
const loadCsvPreview = createLazyModuleLoader(() =>
	import.meta.env.SSR ? pending() : import("#lib/components/CsvPreview.svelte"),
);
const loadPdfPreview = createLazyModuleLoader(() =>
	import.meta.env.SSR ? pending() : import("#lib/components/PdfPreview.svelte"),
);
const loadModelPreview = createLazyModuleLoader(() =>
	import.meta.env.SSR
		? pending()
		: import("#lib/components/ModelPreview.svelte"),
);

/**
 * Single read-only renderer for every file kind.
 *
 * Workspace preview, published file Apps and any other host share this so a
 * file behaves the same everywhere. Editing, diff and other workspace-only
 * concerns stay with the caller; `render` picks the raw or rich form for the
 * text-like kinds.
 */
let {
	file,
	source = file.text ?? "",
	render = "preview",
	readonly = true,
	isMobile = false,
	onDownload,
	allowDrawerSwipe = false,
	initialPosition = null,
	spaceId = null,
	app = null,
	resolveWorkspaceAsset,
	onOpenFile,
	onOpenUrl,
	onInput,
	onVisibleLinesChange,
	imageZoom = $bindable(1),
	imagePanX = $bindable(0),
	imagePanY = $bindable(0),
	imageDragging = $bindable(false),
	markTarget = $bindable(null),
	fallback,
}: {
	file: FileView;
	/** Display source for the text-like kinds (defaults to the raw content). */
	source?: string;
	/** Rich form (markdown / html / csv) or raw source; ignored by media. */
	render?: "preview" | "source";
	readonly?: boolean;
	isMobile?: boolean;
	onDownload?: () => void;
	allowDrawerSwipe?: boolean;
	initialPosition?: WorkspaceFilePosition | null;
	spaceId?: string | null;
	app?: AppRecord | null;
	resolveWorkspaceAsset?: ResolveWorkspaceAsset;
	onOpenFile?: (target: WorkspaceFileLinkTarget) => void | Promise<void>;
	onOpenUrl?: (href: string, event: MouseEvent) => void | Promise<void>;
	onInput?: (value: string) => void;
	onVisibleLinesChange?: (range: { start: number; end: number } | null) => void;
	imageZoom?: number;
	imagePanX?: number;
	imagePanY?: number;
	imageDragging?: boolean;
	markTarget?: PreviewCaptureTarget | null;
	/** Overrides the built-in "cannot preview" panel. */
	fallback?: Snippet;
} = $props();

const locale = $derived(getLocale());
const model = $derived(filePreviewModel(file));
const version = $derived(fileContentKey(file, spaceId));
const playback = $derived.by(() => {
	version;
	const resolve = resolveWorkspaceAsset;
	return untrack(() => {
		const { path, url, mimeType, readVersion, urlExpiresAt } = file;
		const stream =
			url && resolve && urlExpiresAt !== undefined
				? workspaceStream(
						{ src: url, mimeType, readVersion, urlExpiresAt },
						() => resolve(path, { signal: AbortSignal.timeout(15_000) }),
					)
				: undefined;
		return { url, stream };
	});
});
const rich = $derived(render === "preview");
const pdfBase64 = $derived(
	file.url?.startsWith("data:")
		? file.url.slice(file.url.indexOf(",") + 1)
		: null,
);

// Bumping an attempt re-subscribes the matching #await after a failed import.
let editorAttempt = $state(0);
let renderedAttempt = $state(0);
let csvAttempt = $state(0);
let pdfAttempt = $state(0);
let modelAttempt = $state(0);
const editorPromise = $derived.by(() => {
	editorAttempt;
	return loadCodeEditor();
});
const renderedPromise = $derived.by(() => {
	renderedAttempt;
	return loadRenderedPreview();
});
const csvPromise = $derived.by(() => {
	csvAttempt;
	return loadCsvPreview();
});
const pdfPromise = $derived.by(() => {
	pdfAttempt;
	return loadPdfPreview();
});
const modelPromise = $derived.by(() => {
	modelAttempt;
	return loadModelPreview();
});
const modelSource = $derived(
	fileModelSource(file, resolveWorkspaceAsset, spaceId),
);
</script>

{#snippet LazyError(label: string, retry: () => void)}
	<div class="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
		<div class="text-[12px] text-error-soft">{label}</div>
		<button type="button" class="action-btn" onclick={retry}>{m.common_retry({}, { locale })}</button>
	</div>
{/snippet}

{#snippet DefaultFallback()}
	<div class="flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center">
		<div class="text-sm font-semibold text-text-primary">{m.preview_not_available({}, { locale })}</div>
		<div class="text-xs text-text-tertiary">
			{file.mimeType ?? "application/octet-stream"} · {formatBytes(file.size)}
		</div>
		{#if onDownload}
			<button type="button" class="action-btn primary mt-2" onclick={onDownload}>
				{m.download({}, { locale })}
			</button>
		{/if}
	</div>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-1 flex-col bg-bg-content">
	{#if model.kind === "markdown" && rich}
		<div class="flex min-h-0 flex-1 flex-col">
			<MarkdownView
				{source}
				variant="document"
				baseFilePath={file.path}
				{onOpenFile}
				{onOpenUrl}
				{resolveWorkspaceAsset}
			/>
		</div>
	{:else if model.kind === "html" && rich}
		<div class="flex min-h-0 flex-1 flex-col">
			{#await renderedPromise then module}
				{@const RenderedPreview = module.default}
				<RenderedPreview
					name={file.name}
					{source}
					revision={file.text}
					path={file.path}
					{spaceId}
					{readonly}
					{app}
					bind:markTarget
				/>
			{:catch}
				{@render LazyError(m.preview_failed({}, { locale }), () => {
					renderedAttempt += 1;
				})}
			{/await}
		</div>
	{:else if model.kind === "csv" && rich}
		<div class="flex min-h-0 flex-1 flex-col">
			{#await csvPromise then module}
				{@const CsvPreview = module.default}
				<CsvPreview {source} name={file.name} />
			{:catch}
				{@render LazyError(m.preview_failed({}, { locale }), () => {
					csvAttempt += 1;
				})}
			{/await}
		</div>
	{:else if model.isText}
		<div class="flex min-h-0 flex-1 flex-col">
			{#await editorPromise then module}
				{@const CodeEditor = module.default}
				<CodeEditor
					value={source}
					language={model.language}
					{allowDrawerSwipe}
					{initialPosition}
					{readonly}
					{onInput}
					onVisibleLinesChange={(range) => onVisibleLinesChange?.(range)}
				/>
			{:catch}
				{@render LazyError(m.inline_editor_failed({}, { locale }), () => {
					editorAttempt += 1;
				})}
			{/await}
		</div>
	{:else if model.kind === "image" && model.mediaUrl}
		<div class="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-4">
			<ImageViewer
				src={model.mediaUrl}
				alt={file.name}
				bind:zoom={imageZoom}
				bind:panX={imagePanX}
				bind:panY={imagePanY}
				bind:dragging={imageDragging}
				showControls
				class="self-stretch rounded-md"
			/>
		</div>
	{:else if model.kind === "video" && playback.url}
		<div class="flex min-h-0 flex-1 items-center justify-center p-4">
			<VideoPlayer
				src={playback.url}
				stream={playback.stream}
				size={screenVariantSize(1024)}
				naturalWidth={file.media?.width}
				naturalHeight={file.media?.height}
				playsinline
				aria-label={file.name}
				class="max-h-full max-w-full rounded-md"
			>
				<track kind="captions" />
			</VideoPlayer>
		</div>
	{:else if model.kind === "audio" && playback.url}
		<div class="flex min-h-0 flex-1 items-center justify-center p-4">
			<div class="w-full max-w-md">
				<AudioPlayer
					src={playback.url}
					stream={playback.stream}
					title={file.name}
					subtitle={formatBytes(file.size)}
					{onDownload}
				/>
			</div>
		</div>
	{:else if model.kind === "pdf" && file.url}
		<div class="min-h-0 flex-1">
			{#await pdfPromise then module}
				{@const PdfPreview = module.default}
				<PdfPreview
					name={file.name}
					resolveUrl={pdfBase64 === null ? () => currentFileUrl(file, resolveWorkspaceAsset, AbortSignal.timeout(15_000)) : null}
					base64={pdfBase64}
					{version}
					{isMobile}
				/>
			{:catch}
				{@render LazyError(m.pdf_preview_failed({}, { locale }), () => {
					pdfAttempt += 1;
				})}
			{/await}
		</div>
	{:else if model.kind === "model3d" && modelSource}
		{#await modelPromise then module}
			{@const ModelPreview = module.default}
			<ModelPreview source={modelSource} {isMobile} {onDownload} />
		{:catch}
			{@render LazyError(m.model3d_preview_failed({}, { locale }), () => {
				modelAttempt += 1;
			})}
		{/await}
	{:else if fallback}
		{@render fallback()}
	{:else}
		{@render DefaultFallback()}
	{/if}
</div>
