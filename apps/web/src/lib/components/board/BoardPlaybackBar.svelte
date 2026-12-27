<script lang="ts">
import type { BoardPlaybackSnapshot } from "@cohub/protocol";
import type { BoardTransportSend } from "@neta-art/cohub/board/player";
import type { BoardStage } from "@neta-art/cohub/board/stage";
import {
	ListOrdered,
	Pause,
	Play,
	RotateCcw,
	SkipBack,
	SkipForward,
	Volume2,
	VolumeX,
	X,
} from "lucide-svelte";
import { onDestroy, untrack } from "svelte";
import {
	formatBoardTime,
	snapBoardTime,
} from "#lib/board/animation-timeline.ts";
import { createBoardAnimationTransport } from "#lib/board/board-animation-transport.svelte.ts";
import { boardAnimationReach } from "#lib/board/board-media-playback.ts";
import type { BoardEditor } from "#lib/board/editor.svelte.ts";
import BoardMenu, {
	type BoardMenuItem,
} from "#lib/components/board/BoardMenu.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const IDLE_MS = 2500;
const SEEK_STEP_MS = 5000;
const SNAP_PX = 6;
const BAR_GAP_PX = 8;

const {
	editor,
	playback,
	media,
	sound,
	cover = false,
	inset = 0,
	onPlayback,
	onClose,
}: {
	editor: BoardEditor;
	playback: BoardPlaybackSnapshot | null;
	media: BoardStage["media"] | null;
	sound: { blocked: boolean; muted: boolean };
	cover?: boolean;
	inset?: number;
	onPlayback: BoardTransportSend;
	onClose: () => void;
} = $props();

const locale = $derived(getLocale());
const transport = createBoardAnimationTransport({
	editor: untrack(() => editor),
	playback: () => playback,
	send: (command) => onPlayback(command),
});
const animation = $derived(transport.animation);
const duration = $derived(Math.max(1, animation?.duration ?? 1));
const steps = $derived(
	animation?.markers.some((marker) => marker.pause) ?? false,
);
const ended = $derived(!transport.playing && transport.time >= duration);
const playLabel = $derived(
	transport.starting
		? m.common_loading({}, { locale })
		: transport.playing
			? m.board_pause({}, { locale })
			: ended
				? m.board_play_again({}, { locale })
				: m.board_play({}, { locale }),
);
const previousLabel = $derived(
	animation?.markers.length
		? m.board_previous_marker({}, { locale })
		: m.board_restart({}, { locale }),
);
const openedAt = untrack(() => (editor.playhead ? transport.time : null));
let begun = $state(false);
$effect(() => {
	if (transport.playing || transport.time !== openedAt) begun = true;
});
let trackWidth = $state(0);
let pointing = false;
const chapters = $derived(
	animation?.markers.filter((marker) => marker.label) ?? [],
);
const reach = $derived(
	boardAnimationReach(editor.document, transport.animationId),
);
const silent = $derived(sound.blocked || sound.muted);
const soundLabel = $derived(
	sound.blocked
		? m.board_sound_enable({}, { locale })
		: sound.muted
			? m.board_sound_unmute({}, { locale })
			: m.board_sound_mute({}, { locale }),
);

let listAnchor = $state<HTMLButtonElement | null>(null);
let listOpen = $state(false);
const items = $derived<BoardMenuItem[]>([
	...transport.ids.map((id) => ({
		id: `animation-${id}`,
		label: editor.animations[id]?.name || id,
		checked: id === transport.animationId,
		run: () => transport.choose(id),
	})),
	...(chapters.length && transport.ids.length > 1
		? [{ id: "separator", separator: true as const }]
		: []),
	...chapters.map((marker, index) => ({
		id: `chapter-${index}`,
		label: marker.label ?? formatBoardTime(marker.at),
		run: () => transport.seek(marker.at),
	})),
]);

let bar = $state<HTMLDivElement | null>(null);
let idle = $state(false);
let hovered = $state(false);
let focused = $state(false);
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const shown = $derived(
	!idle ||
		hovered ||
		focused ||
		listOpen ||
		!transport.playing ||
		sound.blocked,
);

function wake() {
	idle = false;
	if (idleTimer) clearTimeout(idleTimer);
	idleTimer = setTimeout(() => {
		idleTimer = null;
		idle = true;
	}, IDLE_MS);
}

$effect(() => {
	if (!transport.playing) return;
	untrack(wake);
	const away = () => {
		if (idleTimer) clearTimeout(idleTimer);
		idleTimer = null;
		idle = true;
	};
	const page = document.documentElement;
	window.addEventListener("pointermove", wake, { passive: true });
	window.addEventListener("pointerdown", wake, { passive: true });
	page.addEventListener("pointerleave", away);
	return () => {
		window.removeEventListener("pointermove", wake);
		window.removeEventListener("pointerdown", wake);
		page.removeEventListener("pointerleave", away);
	};
});

onDestroy(() => {
	if (idleTimer) clearTimeout(idleTimer);
});

function toggle() {
	media?.unlock();
	transport.toggle();
}

function scrub(at: number) {
	const reach =
		pointing && trackWidth > 0 ? (SNAP_PX / trackWidth) * duration : 0;
	transport.scrub(
		snapBoardTime(
			at,
			animation?.markers.map((marker) => marker.at) ?? [],
			reach,
		),
	);
}

function release() {
	pointing = false;
	transport.release();
}

function seekBy(delta: number) {
	transport.seek(Math.min(duration, Math.max(0, transport.time + delta)));
}

function toggleSound() {
	if (!media) return;
	if (sound.blocked) {
		media.setMuted(false);
		media.unlock();
	} else media.setMuted(!sound.muted);
}

export function key(event: KeyboardEvent): boolean {
	if (event.metaKey || event.ctrlKey || event.altKey) return false;
	const run =
		event.key === " " || event.key === "k"
			? toggle
			: event.key === "ArrowLeft"
				? () => seekBy(-SEEK_STEP_MS)
				: event.key === "ArrowRight"
					? () => seekBy(SEEK_STEP_MS)
					: event.key.toLowerCase() === "m" && reach.sound
						? toggleSound
						: null;
	if (!run || !animation) return false;
	event.preventDefault();
	if (!event.repeat || event.key.startsWith("Arrow")) run();
	wake();
	return true;
}

export function rise(): number {
	const surface = bar?.offsetParent;
	return bar && surface ? surface.clientHeight - bar.offsetTop + BAR_GAP_PX : 0;
}

export function contains(target: EventTarget | null): boolean {
	return target instanceof Node && Boolean(bar?.contains(target));
}
</script>

{#if animation}
	{#if cover && !begun}
		<div class="cover" style:bottom="{inset}px">
			<button type="button" title={playLabel} aria-label={playLabel} disabled={transport.starting} onclick={toggle}>
				<Play class="h-7 w-7" fill="currentColor" />
			</button>
		</div>
	{/if}
	<div
		bind:this={bar}
		class="playback toolbar-surface"
		class:playback--asleep={!shown}
		role="toolbar"
		tabindex="-1"
		aria-label={m.board_play_animation({}, { locale })}
		onpointerenter={() => { hovered = true; }}
		onpointerleave={() => { hovered = false; }}
		onfocusin={(event) => { focused = (event.target as Element).matches(":focus-visible"); }}
		onfocusout={(event) => { focused = bar?.contains(event.relatedTarget as Node | null) ?? false; }}
	>
		<button type="button" class="tool-key" title={previousLabel} aria-label={previousLabel} disabled={transport.starting || transport.time <= 0} onclick={transport.previous}>
			<SkipBack class="h-3.5 w-3.5" />
		</button>
		<button
			type="button"
			class="tool-key"
			title={playLabel}
			aria-label={playLabel}
			disabled={transport.starting}
			onclick={toggle}
		>
			{#if transport.playing}<Pause class="h-3.5 w-3.5" fill="currentColor" />{:else if ended}<RotateCcw class="h-3.5 w-3.5" />{:else}<Play class="h-3.5 w-3.5" fill="currentColor" />{/if}
		</button>
		{#if steps}
			<button type="button" class="tool-key" title={m.board_next_marker({}, { locale })} aria-label={m.board_next_marker({}, { locale })} disabled={transport.starting || !(transport.held || transport.nextMarker)} onclick={transport.next}>
				<SkipForward class="h-3.5 w-3.5" />
			</button>
		{/if}
		{#if items.length > 1}
			<button
				bind:this={listAnchor}
				type="button"
				class="tool-key name"
				aria-haspopup="menu"
				aria-expanded={listOpen}
				disabled={transport.starting}
				onclick={() => { listOpen = !listOpen; }}
			>
				<ListOrdered class="h-3.5 w-3.5 shrink-0" />
				<span>{animation.name || transport.animationId}</span>
			</button>
		{/if}
		<div class="track" bind:clientWidth={trackWidth}>
			{#each animation.markers as marker}
				<span class="tick" style:--at={marker.at / duration}></span>
			{/each}
			<input
				class="scrub"
				type="range"
				min="0"
				max={duration}
				step="10"
				value={transport.time}
				aria-label={m.board_playhead({}, { locale })}
				aria-valuetext={formatBoardTime(transport.time)}
				disabled={transport.starting}
				onpointerdown={() => { pointing = true; }}
				oninput={(event) => scrub(Number(event.currentTarget.value))}
				onchange={release}
				onpointerup={release}
				onpointercancel={release}
				onblur={release}
			/>
		</div>
		<span class="time">{formatBoardTime(transport.time, 100)}<span class="total"> / {formatBoardTime(duration, 100)}</span></span>
		{#if reach.sound && media}
			<button
				type="button"
				class="tool-key"
				class:sound-off={sound.blocked}
				title={soundLabel}
				aria-label={soundLabel}
				aria-pressed={sound.muted && !sound.blocked}
				onclick={toggleSound}
			>
				{#if silent}<VolumeX class="h-3.5 w-3.5" />{:else}<Volume2 class="h-3.5 w-3.5" />{/if}
				{#if sound.blocked}<span>{soundLabel}</span>{/if}
			</button>
		{/if}
		<button type="button" class="tool-key" title={m.board_close({}, { locale })} aria-label={m.board_close({}, { locale })} onclick={onClose}>
			<X class="h-3.5 w-3.5" />
		</button>
	</div>
	<div class="progress" class:progress--asleep={!shown} style:--at={Math.min(1, transport.time / duration)} aria-hidden="true"></div>
	{#if listOpen && listAnchor}
		<BoardMenu anchor={listAnchor} {items} label={m.board_animation_select({}, { locale })} onClose={() => { listOpen = false; }} />
	{/if}
{/if}

<style>
	.cover {
		position: absolute;
		inset: 0;
		z-index: 26;
		display: grid;
		place-items: center;
		pointer-events: none;
	}
	.cover button {
		display: grid;
		width: 72px;
		height: 72px;
		place-items: center;
		border-radius: 50%;
		background: color-mix(in srgb, black 62%, transparent);
		color: white;
		pointer-events: auto;
		transition: background 150ms ease;
	}
	.cover button:hover {
		background: color-mix(in srgb, black 78%, transparent);
	}
	.cover :global(svg) {
		translate: 2px 0;
	}
	.playback {
		position: absolute;
		bottom: 14px;
		left: 50%;
		z-index: 26;
		width: min(560px, calc(100% - 28px));
		translate: -50% 0;
		transition:
			opacity 200ms ease,
			translate 200ms var(--ease-out);
	}
	.progress {
		position: absolute;
		bottom: 14px;
		left: 50%;
		z-index: 26;
		width: min(560px, calc(100% - 28px));
		height: 2px;
		overflow: hidden;
		translate: -50% 0;
		border-radius: 1px;
		background: color-mix(in srgb, var(--text-tertiary) 30%, transparent);
		opacity: 0;
		pointer-events: none;
		transition: opacity 200ms ease;
	}
	.progress::after {
		content: "";
		position: absolute;
		inset: 0;
		background: var(--brand);
		transform-origin: left;
		scale: var(--at) 1;
	}
	.progress--asleep {
		opacity: 1;
	}
	.playback--asleep {
		opacity: 0;
		translate: -50% 6px;
		pointer-events: none;
	}
	.name {
		max-width: 160px;
		padding: 0 8px;
		font-size: 12px;
	}
	.name span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.track {
		position: relative;
		display: flex;
		flex: 1;
		align-items: center;
		min-width: 60px;
	}
	.scrub {
		position: relative;
		width: 100%;
		accent-color: var(--brand);
	}
	.tick {
		position: absolute;
		top: 50%;
		left: calc(8px + (100% - 16px) * var(--at));
		width: 2px;
		height: 10px;
		translate: -50% -50%;
		border-radius: 1px;
		background: var(--text-tertiary);
		opacity: 0.7;
		pointer-events: none;
	}
	.time {
		flex: none;
		white-space: nowrap;
		color: var(--text-tertiary);
		font-family: var(--font-mono);
		font-size: 11px;
		font-variant-numeric: tabular-nums;
		text-align: right;
	}
	.sound-off {
		padding: 0 10px 0 8px;
		border-color: var(--brand-border);
		background: var(--brand-bg);
		color: var(--brand-muted-fg);
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
	}
	@media (pointer: coarse) {
		.playback,
		.progress {
			bottom: calc(12px + env(safe-area-inset-bottom, 0px));
			width: calc(100% - 16px);
		}
		.playback {
			--tool-key-size: 38px;
		}
		.total {
			display: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.playback,
		.progress {
			transition: none;
		}
	}
</style>
