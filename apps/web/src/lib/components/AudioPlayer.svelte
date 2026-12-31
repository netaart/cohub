<script lang="ts">
import { mediaPreviewCandidates } from "@neta-art/cohub/media";
import {
	Download,
	LoaderCircle,
	Pause,
	Play,
	RotateCcw,
	Volume2,
	VolumeX,
} from "lucide-svelte";
import { untrack } from "svelte";
import type { Attachment } from "svelte/attachments";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { screenVariantSize } from "#lib/media/media-info.ts";
import { mediaClock as clock, nextPlaybackRate } from "#lib/media/playback.ts";
import { m } from "#lib/paraglide/messages.js";
import MediaImage from "#lib/resource-kit/MediaImage.svelte";
import { usesMediaDeck } from "#lib/theme.svelte.ts";

let {
	src,
	stream,
	title,
	subtitle,
	cover,
	onDownload,
	autoplay = false,
	compact = false,
	element = $bindable(null),
	onended,
	onerror,
}: {
	src: string;
	stream?: Attachment<HTMLMediaElement>;
	title?: string | null;
	subtitle?: string | null;
	cover?: string | null;
	onDownload?: () => void;
	autoplay?: boolean;
	compact?: boolean;
	element?: HTMLAudioElement | null;
	onended?: () => void;
	onerror?: () => void;
} = $props();

const locale = $derived(getLocale());
const artwork = $derived(
	cover
		? mediaPreviewCandidates(
				{ type: "audio", previewUrl: cover },
				{ size: screenVariantSize(64), fit: "cover" },
			)
		: [],
);
let playing = $state(false);
let failed = $state(false);
let waiting = $state(false);
let time = $state(0);
let duration = $state(0);
let rate = $state(1);
let volume = $state(1);
let muted = $state(false);
let draft = $state<number | null>(null);
const position = $derived(draft ?? time);
const progress = $derived(
	duration ? Math.min(100, (position / duration) * 100) : 0,
);
const action = $derived(
	failed
		? m.common_retry({}, { locale })
		: playing
			? m.media_pause({}, { locale })
			: m.media_play({}, { locale }),
);
const muteAction = $derived(
	muted ? m.media_unmute({}, { locale }) : m.media_mute({}, { locale }),
);

function play(audio: HTMLAudioElement) {
	void audio.play().catch((error) => {
		if (
			audio !== element ||
			error.name === "AbortError" ||
			error.name === "NotAllowedError"
		)
			return;
		failed = true;
	});
}

const canCue = $derived(usesMediaDeck() && duration > 0 && !failed);
let cue: { id: number; x: number; start: number } | null = null;
let dragged = false;

function startCue(event: PointerEvent) {
	if (!event.isPrimary || event.button !== 0) return;
	dragged = false;
	if (!canCue) return;
	transport.setPointerCapture(event.pointerId);
	cue = { id: event.pointerId, x: event.clientX, start: time };
}

function moveCue(event: PointerEvent) {
	if (!cue || event.pointerId !== cue.id) return;
	const offset = event.clientX - cue.x;
	if (!dragged && Math.abs(offset) < 6) return;
	dragged = true;
	draft = Math.max(
		0,
		Math.min(duration, cue.start + offset * Math.min(duration / 160, 0.1)),
	);
}

function endCue(event: PointerEvent) {
	if (cue?.id !== event.pointerId) return;
	cue = null;
	if (
		event.type === "pointerup" &&
		dragged &&
		element &&
		draft !== null &&
		canCue
	) {
		element.currentTime = time = draft;
	}
	draft = null;
}

function toggle(event: MouseEvent) {
	if (!element || (event.detail > 0 && dragged)) return;
	if (failed) {
		failed = false;
		element.load();
		element.playbackRate = rate;
	}
	if (element.paused) play(element);
	else element.pause();
}

let transport: HTMLButtonElement;
export function focus() {
	transport.focus({ preventScroll: true });
}

$effect(() => {
	const audio = element;
	if (!audio) return;
	time = 0;
	duration = Number.isFinite(audio.duration) ? audio.duration : 0;
	playing = !audio.paused;
	cue = null;
	failed = !!audio.error;
	waiting = false;
	draft = null;
	rate = 1;
	audio.volume = untrack(() => volume);
	audio.muted = untrack(() => muted);
	return () => audio.pause();
});

$effect(() => {
	if (!element || compact) return;
	if (autoplay) play(element);
	else element.pause();
});
</script>

<div
	class="player audio-deck"
	data-playing={playing && !waiting && !failed}
	class:compact
	role="group"
	aria-label={title || m.media_filter_audio({}, { locale })}
>
	{#key src}
		<audio
			bind:this={element}
			{src}
			{@attach stream}
			hidden
			preload="metadata"
			onloadedmetadata={() => (failed = false)}
			ondurationchange={({ currentTarget: audio }) =>
				(duration = Number.isFinite(audio.duration) ? audio.duration : 0)}
			ontimeupdate={({ currentTarget: audio }) => (time = audio.currentTime)}
			onplay={() => (playing = true)}
			onwaiting={() => (waiting = true)}
			onplaying={() => (waiting = false)}
			onpause={() => {
				playing = false;
				waiting = false;
			}}
			onended={() => {
				time = 0;
				onended?.();
			}}
			onerror={() => {
				failed = true;
				onerror?.();
			}}
		></audio>
	{/key}
	<button
		bind:this={transport}
		type="button"
		class="transport media-transport"
		data-playing={playing}
		data-cover={artwork.length > 0 || undefined}
		data-cue={canCue || undefined}
		style:--cue-angle={draft !== null ? `${(draft - time) * 24}deg` : undefined}
		title={canCue ? m.media_disc_hint({ action }, { locale }) : action}
		aria-label={action}
		onpointerdown={startCue}
		onpointermove={moveCue}
		onpointerup={endCue}
		onlostpointercapture={endCue}
		onpointercancel={endCue}
		onclick={toggle}
	>
		{#if artwork.length}
			<MediaImage candidates={artwork} class="absolute inset-0 h-full w-full object-cover" />
		{/if}
		<span class:backed={artwork.length > 0}>
			{#if failed}<RotateCcw size={18} />
			{:else if waiting && playing}<LoaderCircle size={18} class="animate-spin" />
			{:else if playing}<Pause size={18} fill="currentColor" />
			{:else}<Play size={18} fill="currentColor" />{/if}
		</span>
	</button>
	<div class="body">
		{#if !compact}
			<div class="row">
				<strong class="truncate" title={title ?? undefined}>
					{title || m.media_filter_audio({}, { locale })}
				</strong>
				{#if subtitle}<small class="truncate">{subtitle}</small>{/if}
				{#if onDownload}
					<button
						type="button"
						class="ml-auto"
						title={m.audio_download({}, { locale })}
						aria-label={m.audio_download({}, { locale })}
						onclick={onDownload}
					>
						<Download size={15} />
					</button>
				{/if}
			</div>
		{/if}
		{#if failed}
			<span role="alert" class="text-error-soft">{m.audio_playback_failed({}, { locale })}</span>
		{:else}
			<div class="ruler media-timeline" class:dragging={draft !== null} style:--fill="{progress}%">
				<input
					type="range"
					min="0"
					max={duration}
					step="0.1"
					value={position}
					disabled={!duration}
					aria-label={m.media_seek({}, { locale })}
					aria-valuetext="{clock(position)} / {clock(duration)}"
					oninput={(event) => (draft = event.currentTarget.valueAsNumber)}
					onpointercancel={() => (draft = null)}
					onchange={(event) => {
						if (element && duration) element.currentTime = time = event.currentTarget.valueAsNumber;
						draft = null;
					}}
				/>
			</div>
			<div class="row font-mono tabular-nums">
				<span class="time">
					{clock(position)}<span class="total"> / {duration ? clock(duration) : "–:––"}</span>
				</span>
				<button
					type="button"
					class="rate"
					class:changed={rate !== 1}
					title={m.audio_playback_speed({}, { locale })}
					aria-label="{m.audio_playback_speed({}, { locale })} {rate}×"
					onclick={() => {
						if (element)
							element.playbackRate = rate = nextPlaybackRate(rate);
					}}
				>
					{rate}×
				</button>
				<button
					type="button"
					aria-label={muteAction}
					title={muteAction}
					onclick={() => {
						if (element) element.muted = muted = !muted;
					}}
				>
					{#if muted}<VolumeX size={15} />{:else}<Volume2 size={15} />{/if}
				</button>
				<input
					class="volume media-volume"
					style:--fill="{muted ? 0 : volume * 100}%"
					type="range"
					min="0"
					max="100"
					value={muted ? 0 : volume * 100}
					aria-label={m.media_volume({}, { locale })}
					oninput={(event) => {
						if (!element) return;
						const next = event.currentTarget.valueAsNumber / 100;
						if (next) element.volume = volume = next;
						element.muted = muted = !next;
					}}
				/>
			</div>
		{/if}
	</div>
</div>

<style>
	.player {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		padding: 10px 12px;
		background: var(--bg-surface-muted, var(--bg-surface));
		border: 1px solid var(--border-subtle);
		border-radius: 12px;
		color: var(--text-secondary);
		font-size: 11px;
		container-type: inline-size;
	}
	.compact {
		padding: 0;
		border: none;
		background: transparent;
		gap: 8px;
	}
	.body {
		min-width: 0;
		flex: 1;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 28px;
		white-space: nowrap;
	}
	strong {
		color: var(--text-primary);
		font-size: 13px;
		font-weight: 600;
	}
	small {
		font-size: 11px;
	}
	button {
		display: grid;
		place-items: center;
		flex: none;
		min-width: 28px;
		height: 28px;
		border-radius: 6px;
		cursor: pointer;
	}
	.transport {
		position: relative;
		width: 60px;
		height: 60px;
		overflow: hidden;
		border-radius: 9px;
		background: var(--bg-surface-hover);
		color: var(--text-primary);
	}
	.transport span {
		position: relative;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
	}
	.backed {
		color: var(--overlay-control-text);
		background: var(--overlay-scrim);
	}
	.compact .transport {
		width: 44px;
		height: 44px;
	}
	.time {
		margin-right: auto;
		color: var(--text-primary);
	}
	.total {
		color: var(--text-secondary);
	}
	.rate {
		width: 40px;
	}
	.changed {
		color: var(--brand);
	}
	.volume {
		width: 64px;
		height: 28px;
		cursor: pointer;
	}
	.ruler {
		position: relative;
		height: 28px;
	}
	.ruler::before,
	.ruler::after {
		content: "";
		position: absolute;
	}
	.ruler::before {
		inset: 4px 0;
		background: linear-gradient(
			to right,
			var(--brand) var(--fill),
			var(--text-tertiary) var(--fill)
		);
		mask:
			repeating-linear-gradient(90deg, currentColor 0 2px, transparent 2px 5px) center/100% 45%
				no-repeat,
			repeating-linear-gradient(90deg, currentColor 0 2px, transparent 2px 25px) center/100% 75%
				no-repeat;
	}
	.ruler::after {
		inset: 4px auto 4px clamp(0px, var(--fill), 100% - 2px);
		width: 2px;
		background: var(--brand);
		border-radius: 1px;
	}
	.ruler.dragging::after {
		transform: scale(1.5, 1.2);
	}
	.ruler input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		z-index: 1;
		cursor: pointer;
	}
	.ruler:has(:disabled) {
		opacity: 0.4;
	}
	.ruler:has(:focus-visible),
	button:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 1px;
	}
	@media (hover: hover) {
		button:hover {
			background: var(--bg-surface-hover);
			color: var(--text-primary);
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.transport span {
			transition: transform 120ms var(--ease-out);
		}
		.transport:active span {
			transform: scale(0.94);
		}
	}
	@container (max-width:330px) {
		.volume {
			display: none;
		}
		.transport {
			width: 44px;
			height: 44px;
		}
	}
	@container (max-width:245px) {
		.total,
		small {
			display: none;
		}
		.row {
			gap: 0;
		}
	}
	@media (pointer: coarse) {
		.ruler,
		.row button {
			height: 36px;
		}
		.row button {
			min-width: 36px;
		}
	}
</style>
