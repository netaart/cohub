<script lang="ts">
import { imageVariantUrl, mediaPreviewCandidates } from "@neta-art/cohub/media";
import {
	AlertCircle,
	AudioLines,
	Box,
	ChevronLeft,
	ChevronRight,
	Download,
	Film,
	Image as ImageIcon,
	Info,
	Loader2,
	SquareDashedMousePointer,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-svelte";
import { tick, untrack } from "svelte";
import { innerHeight, innerWidth } from "svelte/reactivity/window";
import { dismissOnBack } from "#lib/back-layers.svelte.ts";
import AudioPlayer from "#lib/components/AudioPlayer.svelte";
import ImageViewer from "#lib/components/ImageViewer.svelte";
import LazyModelPreview from "#lib/components/LazyModelPreview.svelte";
import MediaAskBar from "#lib/components/MediaAskBar.svelte";
import MediaFilmstrip from "#lib/components/MediaFilmstrip.svelte";
import MediaMarkLayer from "#lib/components/MediaMarkLayer.svelte";
import {
	type MediaItem,
	mediaLightbox,
} from "#lib/components/media-lightbox.svelte.ts";
import VideoPlayer from "#lib/components/VideoPlayer.svelte";
import { isMobileComposerInput } from "#lib/composer-keyboard.ts";
import { downloads, saveFile } from "#lib/downloads.svelte.ts";
import {
	createGallerySwipe,
	type GallerySwipeOffset,
} from "#lib/gestures/gallery-swipe.ts";
import {
	clampImageZoom,
	IMAGE_MAX_ZOOM,
	IMAGE_MIN_ZOOM,
	IMAGE_ZOOM_STEP,
} from "#lib/gestures/image-gesture.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	clipMediaTitle,
	type MediaMarkRect,
	mediaAsk,
} from "#lib/media/media-ask.svelte.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import { mediaFilename } from "#lib/media-download.ts";
import { remoteModelSource } from "#lib/model3d/remote-source.ts";
import { EASE_OUT } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";
import MediaImage from "#lib/resource-kit/MediaImage.svelte";

const SLIDE_GAP_PX = 16;
const SETTLE_MS = 220;
/** Bottom band of a video that belongs to its native controls. */
const VIDEO_CONTROLS_PX = 56;
const DISMISS_FADE_PX = 400;
/** Movement that turns a press into a drag, so its click can't close. */
const CLICK_SLOP_PX = 6;
/** Past this zoom the screen-sized variant loses detail; load the original. */
const DETAIL_ZOOM = 1.5;
const AUDIO_COVER_PX = 240;
const ASK_TITLE_CHARS = 24;

const locale = $derived(getLocale());
const current = $derived(mediaLightbox.current);
const index = $derived(mediaLightbox.index);
const total = $derived(mediaLightbox.items.length);
const currentSource = $derived(mediaLightbox.source(index));
/** The current slide plus its neighbours, which double as preloads. */
const slides = $derived(
	[index - 1, index, index + 1].filter((slot) => slot >= 0 && slot < total),
);

let rootEl = $state<HTMLDivElement | null>(null);
let stageEl = $state<HTMLDivElement | null>(null);
let zoom = $state(1);
let panX = $state(0);
let panY = $state(0);
let offset = $state<GallerySwipeOffset>({ x: 0, y: 0 });
let settling = $state(false);
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let settleDone: (() => void) | null = null;
let press: { x: number; y: number } | null = null;
/** The current image shows its original (zoomed in, or the variant failed). */
let detail = $state(false);
/** Even the original failed to load. */
let broken = $state(false);

const stageSize = $derived(
	screenVariantSize(
		Math.max(innerWidth.current ?? 0, innerHeight.current ?? 0),
	),
);

/** Screen-sized stills for `item`, most faithful first. */
function previews(item: MediaItem, src?: string) {
	return mediaPreviewCandidates(
		{
			type: item.type,
			url: src,
			previewUrl: item.poster,
			width: item.width,
			height: item.height,
		},
		{ size: stageSize },
	);
}

function imageSrc(src: string) {
	return detail ? src : (imageVariantUrl(src, stageSize) ?? src);
}

/** A failed variant retries as the original; a failed original is final. */
function imageFailed(src: string) {
	if (imageSrc(src) === src) broken = true;
	else detail = true;
}

const coarsePointer =
	typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

function modelSource(item: MediaItem, src: string) {
	return remoteModelSource({
		url: src,
		name: item.filename,
		mimeType: item.mimeType,
	});
}

function aspect(item: MediaItem) {
	return item.width && item.height
		? `${item.width} / ${item.height}`
		: undefined;
}

const imageReady = $derived(
	current?.type === "image" && currentSource.status === "ready",
);
const zoomed = $derived(imageReady && zoom > 1);
const caption = $derived(
	Boolean(
		current?.title ||
			current?.subtitle ||
			current?.onDetails ||
			current?.actions?.length,
	),
);
const trackStyle = $derived(
	`transform: translate3d(${offset.x}px, ${offset.y}px, 0); transition: ${settling ? `transform ${SETTLE_MS}ms ${EASE_OUT}` : "none"};`,
);
const backdropOpacity = $derived(
	1 - Math.min(0.6, Math.max(0, offset.y) / DISMISS_FADE_PX),
);

const askTarget = $derived(mediaAsk.target);
const askRef = $derived(current?.type === "image" ? current.ref : undefined);
const canAsk = $derived(Boolean(askTarget && askRef));
const marks = $derived(askTarget && askRef ? askTarget.marks(askRef) : []);
let marking = $state(false);
let askInput = $state<HTMLTextAreaElement | null>(null);

const askPlaceholder = $derived.by(() => {
	const title = askRef?.title;
	return title
		? m.media_ask_named_placeholder(
				{ title: clipMediaTitle(title, ASK_TITLE_CHARS) },
				{ locale },
			)
		: m.media_ask_placeholder({}, { locale });
});

function toggleMarking() {
	marking = !marking;
	if (marking) setZoom(1);
}

function addMark(rect: MediaMarkRect) {
	const target = askTarget;
	if (!target || !askRef) return;
	const draft = target.draft;
	const floor = Math.max(
		0,
		...Array.from(draft.matchAll(/^#(\d+)(?=\s|$)/gm), (match) =>
			Number(match[1]),
		),
	);
	const n = target.addMark(askRef, rect, floor);
	target.draft = `${draft}${draft && !draft.endsWith("\n") ? "\n" : ""}#${n} `;
	if (isMobileComposerInput()) return;
	void tick().then(() => {
		const input = askInput;
		input?.focus({ preventScroll: true });
		input?.setSelectionRange(input.value.length, input.value.length);
	});
}

function removeMark(n: number) {
	const target = askTarget;
	if (!target || !askRef) return;
	target.removeMark(askRef, n);
	target.draft = target.draft
		.replace(new RegExp(`(^|\\n)#${n}[ \\t]*(?=\\n|$)`), "")
		.replace(/^\n/, "");
}

$effect(() => {
	const target = askTarget;
	const ref = mediaLightbox.open ? askRef : undefined;
	if (!target || !ref) return;
	target.view(ref);
	return () => target.view(null);
});

$effect(() => {
	if (!canAsk) marking = false;
});

// ─── Navigation ───

/** Jump an in-flight settle to its end, so quick input is never dropped. */
function finishSettle() {
	if (settleTimer) clearTimeout(settleTimer);
	const done = settleDone;
	settleTimer = null;
	settleDone = null;
	settling = false;
	done?.();
	offset = { x: 0, y: 0 };
}

function reducedMotion() {
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Animate the track to `target`, then run `done` and rest at zero. */
function settle(target: GallerySwipeOffset, done?: () => void) {
	finishSettle();
	settleDone = done ?? null;
	if (reducedMotion()) return finishSettle();
	settling = true;
	offset = target;
	settleTimer = setTimeout(finishSettle, SETTLE_MS);
}

function step(direction: -1 | 1) {
	finishSettle();
	if (zoomed) return;
	if (direction < 0 ? !mediaLightbox.hasPrev : !mediaLightbox.hasNext) return;
	const width = (stageEl?.clientWidth ?? 0) + SLIDE_GAP_PX;
	settle({ x: -direction * width, y: 0 }, () =>
		mediaLightbox.go(mediaLightbox.index + direction),
	);
}

function jump(target: number) {
	finishSettle();
	mediaLightbox.go(target);
}

function closeThen(run: (() => void) | undefined) {
	mediaLightbox.close();
	run?.();
}

// ─── Gestures ───

function hasFullscreenMedia() {
	const fullscreen = document.fullscreenElement;
	return fullscreen && fullscreen !== rootEl && rootEl?.contains(fullscreen);
}

function canSwipeFrom(event: PointerEvent) {
	if (zoomed || marking || hasFullscreenMedia()) return false;
	const target = event.target instanceof Element ? event.target : null;
	if (
		target?.closest(
			"button, a, input, textarea, footer, [data-model-stage], [data-media-controls]",
		)
	)
		return false;
	const video = target?.closest("video");
	return (
		!video ||
		event.clientY < video.getBoundingClientRect().bottom - VIDEO_CONTROLS_PX
	);
}

const swipe = createGallerySwipe({
	canStart: canSwipeFrom,
	canPrev: () => mediaLightbox.hasPrev,
	canNext: () => mediaLightbox.hasNext,
	onMove: (next) => {
		offset = next;
	},
	onEnd: (outcome) => {
		if (outcome === "dismiss") mediaLightbox.close();
		else if (outcome) step(outcome === "prev" ? -1 : 1);
		else settle({ x: 0, y: 0 });
	},
});

function onPointerDown(event: PointerEvent) {
	press = { x: event.clientX, y: event.clientY };
	finishSettle();
	swipe.onPointerDown(event);
}

/**
 * Hit-test by coordinates: the image stage captures the pointer, so the click
 * targets the stage rather than the image under the finger.
 */
function hitsMedia(x: number, y: number) {
	const media = stageEl?.querySelector("[data-active-slide] :is(img, video)");
	const rect = media?.getBoundingClientRect();
	return (
		!!rect &&
		x >= rect.left &&
		x <= rect.right &&
		y >= rect.top &&
		y <= rect.bottom
	);
}

/** Close on taps outside the media; drags and content taps keep it open. */
function onClick(event: MouseEvent) {
	if (hasFullscreenMedia()) return;
	const { clientX: x, clientY: y } = event;
	if (press && Math.hypot(x - press.x, y - press.y) > CLICK_SLOP_PX) return;
	const target = event.target instanceof Element ? event.target : null;
	if (target?.closest("button, a, input, [data-lightbox-content]")) return;
	if (hitsMedia(x, y)) return;
	if (marking) marking = false;
	else mediaLightbox.close();
}

// ─── Zoom ───

function setZoom(next: number) {
	zoom = clampImageZoom(next);
	panX = 0;
	panY = 0;
}

// ─── Download ───

const downloading = $derived(
	currentSource.status === "ready" && downloads.busy(currentSource.src),
);

function download() {
	const item = current;
	const source = currentSource;
	if (!item || source.status !== "ready") return;
	const url = source.src;
	void saveFile({
		key: url,
		name: mediaFilename({ ...item, src: url }),
		mimeType: item.mimeType,
		source: async () => {
			if (!item.resolve || source.urlExpiresAt === undefined)
				return { kind: "url", url };
			const fresh = await item.resolve();
			if (!fresh) throw new Error("Media is unavailable");
			return {
				kind: "url",
				url: typeof fresh === "string" ? fresh : fresh.src,
			};
		},
	});
}

// ─── Lifecycle ───

// Fresh view per item.
$effect(() => {
	void mediaLightbox.index;
	void mediaLightbox.open;
	zoom = 1;
	panX = 0;
	panY = 0;
	detail = false;
	broken = false;
});

$effect(() => {
	if (zoom > DETAIL_ZOOM) detail = true;
});

// Resolve on-demand sources for the visible window.
$effect(() => {
	const visible = slides;
	const active = index;
	untrack(() => {
		for (const slot of visible) {
			if (slot !== active && mediaLightbox.items[slot]?.type === "3d") continue;
			mediaLightbox.load(slot);
		}
	});
});

$effect(() => {
	if (!mediaLightbox.open) return;
	const original = document.body.style.overflow;
	document.body.style.overflow = "hidden";
	return () => {
		document.body.style.overflow = original;
		settleDone = null;
		finishSettle();
		swipe.reset();
	};
});

dismissOnBack(
	() => mediaLightbox.open,
	() => mediaLightbox.close(),
);

// Focus the dialog while open and hand focus back on close.
$effect(() => {
	const root = rootEl;
	if (!root) return;
	const previous =
		document.activeElement instanceof HTMLElement
			? document.activeElement
			: null;
	// Leaving an iframe fires window focus synchronously; its listeners must not become dependencies.
	untrack(() => root.focus({ preventScroll: true }));
	return () => previous?.focus({ preventScroll: true });
});

$effect(() => {
	if (!mediaLightbox.open) return;
	function onKey(event: KeyboardEvent) {
		if (hasFullscreenMedia()) return;
		// Focused controls (seek and volume sliders, native video) own their keys.
		const target = event.target instanceof Element ? event.target : null;
		if (
			event.key !== "Escape" &&
			target?.closest(
				"input, textarea, select, video, canvas, [contenteditable]",
			)
		)
			return;
		switch (event.key) {
			case "Escape":
				if (marking) marking = false;
				else mediaLightbox.close();
				break;
			case "ArrowLeft":
				step(-1);
				break;
			case "ArrowRight":
				step(1);
				break;
			case "+":
			case "=":
				if (!imageReady || marking) return;
				setZoom(zoom + IMAGE_ZOOM_STEP);
				break;
			case "-":
			case "_":
				if (!imageReady || marking) return;
				setZoom(zoom - IMAGE_ZOOM_STEP);
				break;
			case "0":
				if (!imageReady || marking) return;
				setZoom(1);
				break;
			default:
				return;
		}
		event.preventDefault();
	}
	window.addEventListener("keydown", onKey);
	return () => window.removeEventListener("keydown", onKey);
});
</script>

{#snippet control(label: string, onclick: () => void, Icon: typeof X)}
	<button type="button" class="control" {onclick} title={label} aria-label={label}>
		<Icon class="h-[18px] w-[18px]" />
	</button>
{/snippet}

{#snippet markOverlay()}
	<MediaMarkLayer
		{marks}
		active={marking}
		removeLabel={(n) => m.media_mark_remove({ n }, { locale })}
		onadd={addMark}
		onremove={removeMark}
	/>
{/snippet}

{#snippet pending(item: MediaItem)}
	<MediaImage candidates={previews(item)} loading="eager" class="max-h-full max-w-full object-contain opacity-60 select-none" />
	<Loader2 class="absolute h-6 w-6 animate-spin text-overlay-control-text" />
{/snippet}

{#snippet failed()}
	<div class="flex flex-col items-center gap-3 px-6 text-center" data-lightbox-content>
		<AlertCircle class="h-6 w-6 text-overlay-control-text opacity-70" />
		<p class="text-[13px] leading-5 text-overlay-control-text">{m.media_load_failed({}, { locale })}</p>
	</div>
{/snippet}

{#snippet slide(item: MediaItem, slot: number)}
	{@const active = slot === index}
	{@const source = mediaLightbox.source(slot)}
	{#if item.type === "audio"}
		<div class="flex w-full max-w-md flex-col items-center gap-5 px-4" data-lightbox-content>
			<div class="flex aspect-square w-[min(240px,32vh)] items-center justify-center overflow-hidden rounded-xl bg-overlay-control">
				<MediaImage
					candidates={mediaPreviewCandidates(
						{ type: "audio", previewUrl: item.poster },
						{ size: screenVariantSize(AUDIO_COVER_PX), fit: "cover" },
					)}
					loading="eager"
					class="h-full w-full object-cover"
				>
					{#snippet fallback()}
						<AudioLines class="h-10 w-10 text-overlay-control-text opacity-50" />
					{/snippet}
				</MediaImage>
			</div>
			{#if source.status === "ready"}
				<AudioPlayer src={source.src} title={item.alt ?? item.title} autoplay={active} />
			{:else if source.status === "loading"}
				<Loader2 class="h-6 w-6 animate-spin text-overlay-control-text" />
			{:else}
				{@render failed()}
			{/if}
		</div>
	{:else if !active && item.type === "3d"}
		<MediaImage candidates={previews(item)} alt="" loading="eager" class="max-h-full max-w-full object-contain">
			{#snippet fallback()}<Box class="h-8 w-8 text-overlay-control-text opacity-50" />{/snippet}
		</MediaImage>
	{:else if source.status === "loading"}
		{@render pending(item)}
	{:else if source.status === "error"}
		{@render failed()}
	{:else if item.type === "image" && active && broken}
		{@render failed()}
	{:else if item.type === "image" && active}
		<ImageViewer
			src={imageSrc(source.src)}
			alt={item.alt ?? ""}
			bind:zoom
			bind:panX
			bind:panY
			locked={marking}
			overlay={canAsk && (marking || marks.length > 0) ? markOverlay : undefined}
			class="self-stretch"
			onerror={() => imageFailed(source.src)}
		/>
	{:else if item.type === "3d"}
		{@const model = modelSource(item, source.src)}
		{#if model}
			<div class="model-frame">
				<div class="model-stage" data-model-stage data-lightbox-content>
					<LazyModelPreview source={model} url={source.src} poster={item.poster} isMobile={coarsePointer} />
				</div>
			</div>
		{:else}
			<div class="flex flex-col items-center gap-3 px-6 text-center" data-lightbox-content>
				<Box class="h-8 w-8 text-overlay-control-text opacity-60" strokeWidth={1.5} />
				<p class="max-w-xs text-[13px] leading-5 text-overlay-control-text">{m.model3d_format_unsupported({}, { locale })}</p>
			</div>
		{/if}
	{:else if active && item.type === "video"}
		<!-- svelte-ignore a11y_media_has_caption: Generated and shared videos carry no caption tracks. -->
		<VideoPlayer
			src={source.src}
			stream={source.stream}
			poster={item.poster}
			naturalWidth={item.width}
			naturalHeight={item.height}
			size={stageSize}
			autoplay
			playsinline
			aria-label={item.alt ?? m.media_preview({}, { locale })}
			class="max-h-full max-w-full"
			style="aspect-ratio: {aspect(item) ?? 'auto'}"
		/>
	{:else}
		<!-- Neighbours show stills only: no decoders, and the image variant is
		     the one the active slide reuses from cache. Eager, since slides sit
		     offscreen by transform where lazy images never load. -->
		<MediaImage
			candidates={previews(item, source.src)}
			alt={item.alt ?? ""}
			loading="eager"
			class="max-h-full max-w-full object-contain select-none"
		>
			{#snippet fallback()}
				{#if item.type === "video"}
					<Film class="h-8 w-8 text-overlay-control-text opacity-50" />
				{:else}
					<ImageIcon class="h-8 w-8 text-overlay-control-text opacity-50" />
				{/if}
			{/snippet}
		</MediaImage>
	{/if}
{/snippet}

{#if mediaLightbox.open && current}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: Keys are handled on window; clicks only dismiss. -->
	<div
		bind:this={rootEl}
		class="fixed inset-0 z-[var(--z-lightbox)] flex flex-col outline-none select-none"
		class:bg-bg-content={current.type === "3d"}
		style="touch-action: none;"
		role="dialog"
		aria-modal="true"
		aria-label={m.media_preview({}, { locale })}
		tabindex="-1"
		data-drawer-swipe-ignore
		onpointerdown={onPointerDown}
		onpointermove={swipe.onPointerMove}
		onpointerup={swipe.onPointerUp}
		onpointercancel={swipe.onPointerCancel}
		onclick={onClick}
	>
		<div class="absolute inset-0 bg-overlay-scrim-strong" style:opacity={backdropOpacity} aria-hidden="true"></div>

		<header class="relative z-10 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 px-3 pt-[env(safe-area-inset-top)] sm:px-4">
			{#if total > 1}
				<span class="rounded-full bg-overlay-control px-2.5 py-1 font-mono text-[12px] tabular-nums text-overlay-control-text">
					{index + 1} / {total}
				</span>
			{/if}
			<div class="ml-auto flex items-center gap-2">
				{#if canAsk && imageReady}
					<button type="button" class="control" class:pressed={marking} onclick={toggleMarking} aria-pressed={marking} title={m.media_mark({}, { locale })} aria-label={m.media_mark({}, { locale })}>
						<SquareDashedMousePointer class="h-[18px] w-[18px]" />
					</button>
				{/if}
				{#if imageReady && !marking}
					<div class="hidden items-center gap-0.5 rounded-full bg-overlay-control p-1 sm:flex">
						<button type="button" class="zoom-button" onclick={() => setZoom(zoom - IMAGE_ZOOM_STEP)} disabled={zoom <= IMAGE_MIN_ZOOM} title={m.media_zoom_out({}, { locale })} aria-label={m.media_zoom_out({}, { locale })}>
							<ZoomOut class="h-4 w-4" />
						</button>
						<button type="button" class="zoom-button min-w-11 px-1 font-mono text-[12px] tabular-nums" onclick={() => setZoom(1)} title={m.media_reset_zoom({}, { locale })} aria-label={m.media_reset_zoom({}, { locale })}>
							{Math.round(zoom * 100)}%
						</button>
						<button type="button" class="zoom-button" onclick={() => setZoom(zoom + IMAGE_ZOOM_STEP)} disabled={zoom >= IMAGE_MAX_ZOOM} title={m.media_zoom_in({}, { locale })} aria-label={m.media_zoom_in({}, { locale })}>
							<ZoomIn class="h-4 w-4" />
						</button>
					</div>
				{/if}
				{#if currentSource.status === "ready" && !broken}
					<button type="button" class="control" onclick={download} disabled={downloading} title={m.media_download({}, { locale })} aria-label={m.media_download({}, { locale })}>
						{#if downloading}
							<Loader2 class="h-[18px] w-[18px] animate-spin" />
						{:else}
							<Download class="h-[18px] w-[18px]" />
						{/if}
					</button>
				{/if}
				{@render control(m.common_close({}, { locale }), () => mediaLightbox.close(), X)}
			</div>
		</header>

		<div bind:this={stageEl} class="relative min-h-0 flex-1 overflow-hidden">
			<div class="absolute inset-0" style={trackStyle}>
				{#each slides as slot (slot)}
					<div
						class="absolute inset-0 flex items-center justify-center"
						style:transform={`translateX(calc(${slot - index} * (100% + ${SLIDE_GAP_PX}px)))`}
						data-active-slide={slot === index ? "" : undefined}
						aria-hidden={slot !== index}
						inert={slot !== index}
					>
						{@render slide(mediaLightbox.items[slot], slot)}
					</div>
				{/each}
			</div>

			{#if marking}
				<p class="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-full bg-overlay-control px-3 py-1 text-[12px] text-overlay-control-text">
					{m.media_mark_hint({}, { locale })}
				</p>
			{/if}

			{#if !zoomed}
				{#if mediaLightbox.hasPrev}
					<div class="nav left-2 sm:left-4">
						{@render control(m.media_previous({}, { locale }), () => step(-1), ChevronLeft)}
					</div>
				{/if}
				{#if mediaLightbox.hasNext}
					<div class="nav right-2 sm:right-4">
						{@render control(m.media_next({}, { locale }), () => step(1), ChevronRight)}
					</div>
				{/if}
			{/if}
		</div>

		{#if caption || total > 1 || canAsk}
			<footer class="relative z-10 mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-3 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]" data-lightbox-content>
				{#if caption}
					<div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
						<div class="min-w-0 flex-1 select-text">
							{#if current.title}
								<p class="line-clamp-2 text-[13px] leading-5 text-overlay-control-text" title={current.title}>{current.title}</p>
							{/if}
							{#if current.subtitle}
								<p class="mt-0.5 truncate font-mono text-[11px] leading-4 text-overlay-control-text/60">{current.subtitle}</p>
							{/if}
						</div>
						<div class="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
							{#each current.actions ?? [] as action (action.label)}
								<button type="button" class="pill" onclick={() => closeThen(action.run)}>
									<action.icon class="h-3.5 w-3.5" />
									{action.label}
								</button>
							{/each}
							{#if current.onDetails}
								<button type="button" class="pill" onclick={() => closeThen(current.onDetails)}>
									<Info class="h-3.5 w-3.5" />
									{m.generation_task_details({}, { locale })}
								</button>
							{/if}
						</div>
					</div>
				{/if}
				{#if total > 1}
					<div class="filmstrip-slot">
						<MediaFilmstrip items={mediaLightbox.items} {index} label={m.media_gallery({}, { locale })} onselect={jump} />
					</div>
				{/if}
				{#if canAsk && askTarget}
					<MediaAskBar
						target={askTarget}
						bind:inputEl={askInput}
						placeholder={askPlaceholder}
						sendLabel={m.media_ask_send({}, { locale })}
						sentLabel={m.media_ask_sent({}, { locale })}
						failedLabel={m.media_ask_failed({}, { locale })}
					/>
				{/if}
			</footer>
		{/if}
	</div>
{/if}

<style>
	.model-frame {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		container-type: size;
	}

	.model-stage {
		display: flex;
		width: min(100cqw, 100cqh);
		height: min(calc(100cqw + 96px), 100cqh);
	}

	.control {
		display: inline-flex;
		height: 36px;
		width: 36px;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--overlay-control-bg);
		color: var(--overlay-control-text);
		transition: background-color 120ms ease;
	}

	.control:hover {
		background: var(--overlay-control-bg-hover);
	}

	.control:disabled {
		opacity: 0.5;
	}

	.control.pressed {
		background: var(--brand);
		color: var(--brand-contrast-fg);
	}

	@media (pointer: coarse) {
		footer:focus-within .filmstrip-slot {
			display: none;
		}
	}

	.zoom-button {
		display: inline-flex;
		height: 28px;
		min-width: 28px;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		color: var(--overlay-control-text);
		transition: background-color 120ms ease;
	}

	@media (hover: hover) {
		.zoom-button:hover:not(:disabled) {
			background: var(--overlay-control-bg-hover);
		}
	}

	@media (pointer: coarse) {
		.zoom-button {
			height: 44px;
			min-width: 44px;
		}
	}

	.zoom-button:disabled {
		opacity: 0.4;
	}

	.nav {
		position: absolute;
		top: 50%;
		z-index: 10;
		transform: translateY(-50%);
	}

	.pill {
		display: inline-flex;
		height: 28px;
		align-items: center;
		gap: 6px;
		border-radius: 999px;
		background: var(--overlay-control-bg);
		padding: 0 12px;
		font-size: 12px;
		color: var(--overlay-control-text);
		transition: background-color 120ms ease;
	}

	.pill:hover {
		background: var(--overlay-control-bg-hover);
	}

	.control:focus-visible,
	.zoom-button:focus-visible,
	.pill:focus-visible {
		outline: 2px solid var(--overlay-control-text);
		outline-offset: 2px;
	}
</style>
