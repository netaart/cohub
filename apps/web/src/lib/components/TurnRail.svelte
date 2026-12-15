<script lang="ts">
import type {
	SessionTurnIndexItem,
	SessionTurnRecord,
} from "@cohub/protocol/model";
import { Loader2 } from "lucide-svelte";
import { onDestroy } from "svelte";
import TurnNavigatorPanel from "#lib/components/TurnNavigatorPanel.svelte";
import { layoutTurnRailDots } from "#lib/features/session-chat/turn-rail-markers.ts";
import { toIntlTag } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

type Marker = {
	turn: SessionTurnIndexItem;
	top: number;
	loaded: boolean;
	current: boolean;
};

type Props = {
	turns: SessionTurnIndexItem[];
	loadedTurns?: SessionTurnRecord[];
	bottomOffset?: number;
	olderCount?: number;
	newerCount?: number;
	hasMoreOlder?: boolean;
	hasMoreNewer?: boolean;
	loadingOlder?: boolean;
	loadingNewer?: boolean;
	currentSequence?: number | null;
	loadingSequence?: number | null;
	onJump?: (sequence: number) => void;
	onLoadOlder?: () => void;
	onLoadNewer?: () => void;
};

let {
	turns,
	loadedTurns = [],
	bottomOffset = 0,
	olderCount = 0,
	newerCount = 0,
	hasMoreOlder = false,
	hasMoreNewer = false,
	loadingOlder = false,
	loadingNewer = false,
	currentSequence = null,
	loadingSequence = null,
	onJump,
	onLoadOlder,
	onLoadNewer,
}: Props = $props();

const locale = $derived(getLocale());

let navigatorOpen = $state(false);
let railEl = $state<HTMLDivElement | null>(null);
let navigatorEl = $state<HTMLDivElement | null>(null);
let railHeight = $state(0);
let hoveredSequence = $state<number | null>(null);
let navigatorTop = $state(8);
let navigatorAnchorOffset = $state(42);
let closeTimer: ReturnType<typeof setTimeout> | null = null;

const loadedSequences = $derived(
	new Set(loadedTurns.map((turn) => turn.sequence)),
);
const effectiveCurrent = $derived.by(() => {
	if (currentSequence != null) return currentSequence;
	return loadedTurns.at(-1)?.sequence ?? null;
});
const dots = $derived(layoutTurnRailDots(turns.length, railHeight));
const markers = $derived.by<Marker[]>(() =>
	turns.map((turn, index) => ({
		turn,
		top: dots.start + index * dots.pitch,
		loaded: loadedSequences.has(turn.sequence),
		current: effectiveCurrent === turn.sequence,
	})),
);
const dotHeight = $derived(clamp(dots.pitch - 4, 2, 8));
const shouldShow = $derived(
	markers.length > 1 || hasMoreOlder || hasMoreNewer || loadingOlder,
);
const navigatorSequence = $derived(hoveredSequence ?? effectiveCurrent);
const navigatorAnchorY = $derived(
	markers.find((marker) => marker.turn.sequence === navigatorSequence)?.top ??
		0,
);

function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

function updateNavigatorPosition() {
	if (!railEl || !navigatorEl) return;
	const panelHeight = navigatorEl.getBoundingClientRect().height;
	if (railHeight <= 0 || panelHeight <= 0) return;

	const anchorY = navigatorAnchorY;
	const minTop = 8;
	const maxTop = Math.max(minTop, railHeight - panelHeight - 8);
	const nextTop = clamp(anchorY - panelHeight * 0.34, minTop, maxTop);
	navigatorTop = nextTop;
	navigatorAnchorOffset = clamp(anchorY - nextTop, 18, panelHeight - 18);
}

function statusClass(status: SessionTurnIndexItem["status"]) {
	if (status === "failed") return "bg-error-soft";
	if (status === "running") return "bg-info";
	if (status === "interrupted") return "bg-warning-soft";
	return "bg-text-tertiary";
}

const compactCountFormatter = $derived(
	new Intl.NumberFormat(toIntlTag(locale), { notation: "compact" }),
);

function countLabel(count: number) {
	if (count <= 0) return m.turnrail_more({}, { locale });
	return compactCountFormatter.format(count);
}

function clearCloseTimer() {
	if (!closeTimer) return;
	clearTimeout(closeTimer);
	closeTimer = null;
}

function openNavigatorForSequence(sequence: number) {
	clearCloseTimer();
	hoveredSequence = sequence;
	navigatorOpen = true;
}

function closeNavigator() {
	clearCloseTimer();
	navigatorOpen = false;
	hoveredSequence = null;
}

function jumpFromNavigator(sequence: number) {
	closeNavigator();
	onJump?.(sequence);
}

function jumpFromMarker(sequence: number) {
	closeNavigator();
	onJump?.(sequence);
}

function scheduleNavigatorClose() {
	clearCloseTimer();
	closeTimer = setTimeout(() => {
		navigatorOpen = false;
		hoveredSequence = null;
		closeTimer = null;
	}, 180);
}

function handleFocusOut(event: FocusEvent) {
	const nextTarget = event.relatedTarget;
	if (nextTarget instanceof Node && railEl?.contains(nextTarget)) return;
	scheduleNavigatorClose();
}

function handleKeydown(event: KeyboardEvent) {
	if (event.key === "Escape") {
		event.stopPropagation();
		closeNavigator();
	}
}

$effect(() => {
	const anchorY = navigatorAnchorY;
	if (!navigatorOpen) return;
	const frame = requestAnimationFrame(() => {
		void anchorY;
		updateNavigatorPosition();
	});
	return () => cancelAnimationFrame(frame);
});

$effect(() => {
	if (typeof window === "undefined") return;
	window.addEventListener("resize", updateNavigatorPosition);
	return () => window.removeEventListener("resize", updateNavigatorPosition);
});

onDestroy(clearCloseTimer);
</script>

{#if shouldShow}
	<div
		bind:this={railEl}
		bind:clientHeight={railHeight}
		class="group/rail pointer-events-none absolute right-3 top-0 z-10 hidden w-7 isolate lg:block"
		role="presentation"
		style:bottom={`${bottomOffset}px`}
		onmouseleave={scheduleNavigatorClose}
		onfocusout={handleFocusOut}
		onkeydown={handleKeydown}
	>
		{#if railHeight > 0 && markers.length > 1}
			<div
				class="absolute right-[13.5px] w-px bg-border-subtle/65 transition-colors duration-150 group-hover/rail:bg-border-subtle"
				style:top={`${dots.start}px`}
				style:height={`${dots.pitch * (markers.length - 1)}px`}
			></div>
		{/if}
		{#if hasMoreOlder || olderCount > 0 || loadingOlder}
			<button
				type="button"
				class="group pointer-events-auto absolute right-[2px] flex h-6 w-6 items-center justify-center"
				style:top={`${dots.start - 30}px`}
				aria-label={olderCount > 0
								? m.turnrail_load_older_n({ count: olderCount }, { locale })
								: m.turnrail_load_older({}, { locale })}
				onclick={() => onLoadOlder?.()}
			>
				<span class="absolute h-4 w-1 rounded-full bg-gradient-to-b from-text-placeholder/55 to-transparent opacity-70 transition-opacity group-hover:opacity-100"></span>
				{#if loadingOlder}
					<Loader2 class="absolute h-3 w-3 animate-spin text-text-tertiary" />
				{:else}
					<span class="absolute -top-0.5 h-1 w-1 rounded-full bg-text-placeholder/70"></span>
					<span class="absolute top-1 h-1 w-1 rounded-full bg-text-placeholder/45"></span>
					<span class="absolute top-2.5 h-1 w-1 rounded-full bg-text-placeholder/25"></span>
				{/if}
				<span class="pointer-events-none absolute right-7 hidden whitespace-nowrap rounded-md border border-border-subtle bg-bg-primary px-2 py-1 text-[10px] text-text-tertiary shadow-[0_6px_20px_rgba(0,0,0,0.18)] group-hover:block">
					{m.turnrail_older_unloaded({ count: countLabel(olderCount) }, { locale })}
				</span>
			</button>
		{/if}
		{#each railHeight > 0 ? markers : [] as marker (`${marker.turn.sequence}:${marker.turn.id}`)}
			<button
				type="button"
				class="group pointer-events-auto absolute right-[2px] z-20 flex w-6 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-brand/35"
				style:top={`${marker.top}px`}
				style:height={`${dots.hitHeight}px`}
				aria-label={m.turnrail_jump_turn({ n: marker.turn.sequence }, { locale })}
				onfocus={() => openNavigatorForSequence(marker.turn.sequence)}
				onmouseenter={() => openNavigatorForSequence(marker.turn.sequence)}
				onclick={() => jumpFromMarker(marker.turn.sequence)}
			>
				<span
					role="presentation"
					class={`pointer-events-none block rounded-full ring-1 ring-bg-content/90 transition-[width,opacity,background-color,box-shadow] duration-150 ${marker.current ? 'w-3 bg-brand opacity-100 shadow-[0_0_0_3px_rgba(255,62,0,0.20)]' : `w-1.5 group-hover:w-2.5 group-hover:opacity-100 ${statusClass(marker.turn.status)} ${marker.loaded ? 'opacity-85' : 'opacity-35'}`}`}
					style:height={`${marker.current ? dotHeight + 4 : dotHeight}px`}
				></span>
				{#if loadingSequence === marker.turn.sequence}
					<Loader2 class="absolute h-3 w-3 animate-spin text-brand" />
				{/if}
			</button>
		{/each}
		{#if hasMoreNewer || newerCount > 0}
			<button
				type="button"
				class="group pointer-events-auto absolute right-[2px] flex h-6 w-6 items-center justify-center"
				style:top={`${dots.start + dots.pitch * Math.max(0, markers.length - 1) + 12}px`}
				aria-label={newerCount > 0
								? m.turnrail_load_newer_n({ count: newerCount }, { locale })
								: m.turnrail_load_newer({}, { locale })}
				onclick={() => onLoadNewer?.()}
			>
				<span class="absolute h-4 w-1 rounded-full bg-gradient-to-t from-text-placeholder/55 to-transparent opacity-70 transition-opacity group-hover:opacity-100"></span>
				<span class="absolute -bottom-0.5 h-1 w-1 rounded-full bg-text-placeholder/70"></span>
				<span class="absolute bottom-1 h-1 w-1 rounded-full bg-text-placeholder/45"></span>
				<span class="absolute bottom-2.5 h-1 w-1 rounded-full bg-text-placeholder/25"></span>
				<span class="pointer-events-none absolute right-7 hidden whitespace-nowrap rounded-md border border-border-subtle bg-bg-primary px-2 py-1 text-[10px] text-text-tertiary shadow-[0_6px_20px_rgba(0,0,0,0.18)] group-hover:block">
					{m.turnrail_newer_unloaded({ count: countLabel(newerCount) }, { locale })}
				</span>
			</button>
		{/if}
		{#if navigatorOpen}
			<div
				bind:this={navigatorEl}
				class="pointer-events-auto absolute right-8 z-50"
				role="presentation"
				style:top={`${navigatorTop}px`}
				onmouseenter={clearCloseTimer}
				onmouseleave={scheduleNavigatorClose}
			>
				<span
					class="pointer-events-none absolute -right-8 h-8 w-8 -translate-y-1/2"
					style:top={`${navigatorAnchorOffset}px`}
					aria-hidden="true"
				></span>
				<TurnNavigatorPanel
					turns={turns}
					currentSequence={hoveredSequence ?? effectiveCurrent}
					hasMoreOlder={hasMoreOlder}
					hasMoreNewer={hasMoreNewer}
					loadingOlder={loadingOlder}
					loadingNewer={loadingNewer}
					onJump={jumpFromNavigator}
					onLoadOlder={onLoadOlder}
					onLoadNewer={onLoadNewer}
				/>
			</div>
		{/if}
	</div>
{/if}
