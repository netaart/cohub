<script lang="ts">
import {
	Maximize,
	Minimize,
	Pause,
	Play,
	SlidersHorizontal,
	Volume2,
	VolumeX,
} from "lucide-svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { mediaClock, nextPlaybackRate } from "#lib/media/playback.ts";
import { m } from "#lib/paraglide/messages.js";

let {
	video,
	native = $bindable(false),
}: { video: HTMLVideoElement; native: boolean } = $props();
const locale = $derived(getLocale());
let playing = $state(false);
let time = $state(0);
let duration = $state(0);
let draft = $state<number | null>(null);
let volume = $state(1);
let muted = $state(false);
let rate = $state(1);
let full = $state(false);
let transport = $state<HTMLButtonElement>();
const position = $derived(draft ?? time);
const playLabel = $derived(
	playing ? m.media_pause({}, { locale }) : m.media_play({}, { locale }),
);
const muteLabel = $derived(
	muted ? m.media_unmute({}, { locale }) : m.media_mute({}, { locale }),
);
const screenLabel = $derived(
	full
		? m.display_exit_fullscreen({}, { locale })
		: m.display_fullscreen({}, { locale }),
);
const switchLabel = $derived(
	native
		? m.media_custom_controls({}, { locale })
		: m.media_native_controls({}, { locale }),
);

function toggle() {
	if (video.paused) {
		void video.play().catch((error) => {
			if (error.name !== "AbortError") native = true;
		});
	} else video.pause();
}

async function fullscreen() {
	const stage = video.parentElement;
	try {
		if (full) await document.exitFullscreen();
		else if (stage?.requestFullscreen && document.fullscreenEnabled)
			await stage.requestFullscreen();
		else if ("webkitEnterFullscreen" in video)
			(video.webkitEnterFullscreen as () => void)();
		else native = true;
	} catch {
		native = true;
	}
}

$effect(() => {
	const el = video;
	const controller = new AbortController();
	const { signal } = controller;
	function sync() {
		playing = !el.paused && !el.ended;
		duration = Number.isFinite(el.duration) ? el.duration : 0;
		volume = el.volume;
		muted = el.muted || !volume;
		rate = el.playbackRate;
		full =
			!!document.fullscreenElement &&
			document.fullscreenElement === el.parentElement;
	}
	function reset() {
		draft = null;
		time = el.currentTime;
		sync();
	}
	reset();
	for (const name of [
		"play",
		"pause",
		"ended",
		"durationchange",
		"ratechange",
		"volumechange",
	]) {
		el.addEventListener(name, sync, { signal });
	}
	el.addEventListener("emptied", reset, { signal });
	el.addEventListener("timeupdate", () => (time = el.currentTime), { signal });
	el.addEventListener(
		"error",
		() => {
			if (native) return;
			native = true;
			el.addEventListener("loadedmetadata", () => (native = false), {
				once: true,
				signal,
			});
		},
		{ signal },
	);
	document.addEventListener("fullscreenchange", sync, { signal });
	if (el.error) native = true;
	return () => controller.abort();
});

$effect(() => {
	if (native) return;
	const el = video;
	if (document.activeElement === el) transport?.focus({ preventScroll: true });
	el.addEventListener("click", toggle);
	return () => el.removeEventListener("click", toggle);
});
</script>

<div data-lightbox-content data-media-controls class="video-deck" class:native role="group" aria-label={m.media_preview({}, { locale })}>
	{#if !native}
		<button type="button" bind:this={transport} class="media-transport" data-playing={playing} aria-label={playLabel} title={playLabel} onclick={toggle}>
			{#if playing}<Pause size={16} fill="currentColor" />{:else}<Play size={16} fill="currentColor" />{/if}
		</button>
		<div class="media-timeline" style:--fill="{duration ? Math.min(100, position * 100 / duration) : 0}%">
			<input type="range" min="0" max={duration} step="0.1" value={position} disabled={!duration}
				aria-label={m.media_seek({}, { locale })} aria-valuetext="{mediaClock(position)} / {mediaClock(duration)}"
				oninput={(event) => (draft = event.currentTarget.valueAsNumber)}
				onpointercancel={() => (draft = null)}
				onchange={(event) => {
					if (duration) video.currentTime = time = event.currentTarget.valueAsNumber;
					draft = null;
				}}
			/>
		</div>
		<span class="time">{mediaClock(position)}<span class="total"> / {duration ? mediaClock(duration) : "–:––"}</span></span>
		<button type="button" class="rate" class:changed={rate !== 1} aria-label="{m.audio_playback_speed({}, { locale })} {rate}×" title={m.audio_playback_speed({}, { locale })} onclick={() => (video.playbackRate = nextPlaybackRate(rate))}>{rate}×</button>
		<button type="button" aria-label={muteLabel} title={muteLabel} onclick={() => {
			if (!video.volume) video.volume = 1;
			video.muted = !muted;
		}}>{#if muted}<VolumeX size={16} />{:else}<Volume2 size={16} />{/if}</button>
		<input type="range" class="media-volume" min="0" max="100" value={muted ? 0 : volume * 100} style:--fill="{muted ? 0 : volume * 100}%" aria-label={m.media_volume({}, { locale })} oninput={(event) => {
			const value = event.currentTarget.valueAsNumber / 100;
			if (value) video.volume = value;
			video.muted = !value;
		}} />
		<button type="button" aria-label={screenLabel} title={screenLabel} onclick={fullscreen}>{#if full}<Minimize size={16} />{:else}<Maximize size={16} />{/if}</button>
	{/if}
	<button type="button" aria-label={switchLabel} title={switchLabel} onclick={() => (native = !native)}><SlidersHorizontal size={15} /></button>
</div>
