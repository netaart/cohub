<script lang="ts">
import type { SessionTurnIndexItem } from "@cohub/protocol/model";
import { Loader2 } from "lucide-svelte";
import { onDestroy, untrack } from "svelte";
import TurnNavigatorPanel from "#lib/components/TurnNavigatorPanel.svelte";
import type { TurnAnchorGeometry } from "#lib/features/session-chat/session-scroll-controller.svelte.ts";
import {
	layoutTurnRailSegments,
	layoutTurnRailThumb,
	turnRailScrollTopAt,
} from "#lib/features/session-chat/turn-rail-markers.ts";
import { toIntlTag } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

type Props = {
	turns: SessionTurnIndexItem[];
	geometry: TurnAnchorGeometry;
	scrollTop: number;
	clientHeight: number;
	bottomOffset?: number;
	currentSequence?: number | null;
	hasMoreOlder?: boolean;
	hasMoreNewer?: boolean;
	loadingOlder?: boolean;
	loadingNewer?: boolean;
	onJump?: (sequence: number) => void;
	onDrag?: (scrollTop: number) => void;
	onDraggingChange?: (dragging: boolean) => void;
	onLoadOlder?: () => void;
	onLoadNewer?: () => void;
};

let {
	turns,
	geometry,
	scrollTop,
	clientHeight,
	bottomOffset = 0,
	currentSequence = null,
	hasMoreOlder = false,
	hasMoreNewer = false,
	loadingOlder = false,
	loadingNewer = false,
	onJump,
	onDrag,
	onDraggingChange,
	onLoadOlder,
	onLoadNewer,
}: Props = $props();

const STUB_SPACE_PX = 28;
const EDGE_SPACE_PX = 4;

const locale = $derived(getLocale());

let railEl = $state<HTMLDivElement | null>(null);
let trackEl = $state<HTMLDivElement | null>(null);
let navigatorEl = $state<HTMLDivElement | null>(null);
let railHeight = $state(0);
let dragging = $state(false);
let navigatorOpen = $state(false);
let hoveredSequence = $state<number | null>(null);
let navigatorTop = $state(8);
let navigatorAnchorOffset = $state(42);
let grabOffset = 0;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

const anchors = $derived(geometry.anchors);
const firstSequence = $derived(anchors[0]?.sequence ?? null);
const lastSequence = $derived(anchors.at(-1)?.sequence ?? null);
const olderTurns = $derived(
	firstSequence == null ? [] : turns.filter((t) => t.sequence < firstSequence),
);
const newerTurns = $derived(
	lastSequence == null ? [] : turns.filter((t) => t.sequence > lastSequence),
);
const showOlder = $derived(
	olderTurns.length > 0 || hasMoreOlder || loadingOlder,
);
const showNewer = $derived(newerTurns.length > 0 || hasMoreNewer);
const trackTop = $derived(showOlder ? STUB_SPACE_PX : EDGE_SPACE_PX);
const trackHeight = $derived(
	Math.max(
		0,
		railHeight - trackTop - (showNewer ? STUB_SPACE_PX : EDGE_SPACE_PX),
	),
);
const segments = $derived(
	layoutTurnRailSegments(anchors, geometry.contentHeight, trackHeight),
);
const turnBySequence = $derived(
	new Map(turns.map((turn) => [turn.sequence, turn])),
);
const thumb = $derived(
	layoutTurnRailThumb(
		{ scrollTop, clientHeight },
		geometry.contentHeight,
		trackHeight,
	),
);
const shouldShow = $derived(
	anchors.length > 0 &&
		(geometry.contentHeight > clientHeight + 1 ||
			anchors.length > 1 ||
			showOlder ||
			showNewer),
);
const navigatorSequence = $derived(hoveredSequence ?? currentSequence);
const navigatorAnchorY = $derived.by(() => {
	const segment = segments.find((s) => s.sequence === navigatorSequence);
	return segment ? trackTop + segment.top + segment.height / 2 : trackTop;
});

const compactCount = $derived(
	new Intl.NumberFormat(toIntlTag(locale), { notation: "compact" }),
);
const olderLabel = $derived(
	olderTurns.length > 0
		? m.turnrail_older(
				{ count: compactCount.format(olderTurns.length) },
				{ locale },
			)
		: m.turnrail_older_more({}, { locale }),
);
const newerLabel = $derived(
	newerTurns.length > 0
		? m.turnrail_newer(
				{ count: compactCount.format(newerTurns.length) },
				{ locale },
			)
		: m.turnrail_newer_more({}, { locale }),
);

function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

function statusClass(status: SessionTurnIndexItem["status"] | undefined) {
	if (status === "failed") return "bg-error-soft";
	if (status === "running") return "bg-info";
	if (status === "interrupted") return "bg-warning-soft";
	return "bg-text-tertiary";
}

function dragTo(clientY: number) {
	if (!trackEl) return;
	const trackY = clientY - trackEl.getBoundingClientRect().top - grabOffset;
	onDrag?.(
		turnRailScrollTopAt(
			trackY,
			clientHeight,
			geometry.contentHeight,
			trackHeight,
		),
	);
}

function startDrag(event: PointerEvent) {
	if (event.button !== 0) return;
	event.preventDefault();
	closeNavigator();
	const target = event.currentTarget as HTMLElement;
	target.setPointerCapture(event.pointerId);
	grabOffset = event.clientY - target.getBoundingClientRect().top;
	dragging = true;
	onDraggingChange?.(true);
}

function moveDrag(event: PointerEvent) {
	if (dragging) dragTo(event.clientY);
}

function endDrag() {
	if (!dragging) return;
	dragging = false;
	onDraggingChange?.(false);
}

function showOlderTurns() {
	const previous = olderTurns.at(-1);
	if (previous) onJump?.(previous.sequence);
	else onLoadOlder?.();
}

function showNewerTurns() {
	const next = newerTurns[0];
	if (next) onJump?.(next.sequence);
	else onLoadNewer?.();
}

function updateNavigatorPosition() {
	if (!navigatorEl || railHeight <= 0) return;
	const panelHeight = navigatorEl.getBoundingClientRect().height;
	if (panelHeight <= 0) return;
	const maxTop = Math.max(8, railHeight - panelHeight - 8);
	navigatorTop = clamp(navigatorAnchorY - panelHeight * 0.34, 8, maxTop);
	navigatorAnchorOffset = clamp(
		navigatorAnchorY - navigatorTop,
		18,
		panelHeight - 18,
	);
}

function clearCloseTimer() {
	if (!closeTimer) return;
	clearTimeout(closeTimer);
	closeTimer = null;
}

function openNavigatorFor(sequence: number) {
	if (dragging) return;
	clearCloseTimer();
	hoveredSequence = sequence;
	navigatorOpen = true;
}

function closeNavigator() {
	clearCloseTimer();
	navigatorOpen = false;
	hoveredSequence = null;
}

function scheduleNavigatorClose() {
	clearCloseTimer();
	closeTimer = setTimeout(() => {
		if (navigatorEl?.contains(document.activeElement)) return;
		closeNavigator();
	}, 180);
}

function jump(sequence: number) {
	closeNavigator();
	onJump?.(sequence);
}

function handleFocusOut(event: FocusEvent) {
	const next = event.relatedTarget;
	if (next instanceof Node && railEl?.contains(next)) return;
	scheduleNavigatorClose();
}

function handleKeydown(event: KeyboardEvent) {
	if (event.key !== "Escape") return;
	event.stopPropagation();
	closeNavigator();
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
	if (!thumb) untrack(endDrag);
});

onDestroy(() => {
	clearCloseTimer();
	if (dragging) onDraggingChange?.(false);
});
</script>

{#if shouldShow}
	<div
		bind:this={railEl}
		bind:clientHeight={railHeight}
		class="group/rail pointer-events-none absolute right-1 top-0 z-10 hidden w-7 isolate lg:block"
		role="presentation"
		style:bottom={`${bottomOffset}px`}
		onmouseleave={scheduleNavigatorClose}
		onfocusout={handleFocusOut}
		onkeydown={handleKeydown}
	>
		{#if showOlder}
			<button
				type="button"
				class="group pointer-events-auto absolute right-[2px] top-0.5 flex h-6 w-6 items-center justify-center"
				aria-label={olderLabel}
				onclick={showOlderTurns}
			>
				{#if loadingOlder}
					<Loader2 class="h-3 w-3 animate-spin text-text-tertiary" />
				{:else}
					<span class="absolute top-1 h-1 w-1 rounded-full bg-text-placeholder/25"></span>
					<span class="absolute top-2.5 h-1 w-1 rounded-full bg-text-placeholder/45"></span>
					<span class="absolute top-4 h-1 w-1 rounded-full bg-text-placeholder/70"></span>
				{/if}
				<span class="pointer-events-none absolute right-7 hidden whitespace-nowrap rounded-md border border-border-subtle bg-bg-primary px-2 py-1 text-[10px] text-text-tertiary shadow-[0_6px_20px_rgba(0,0,0,0.18)] group-hover:block">
					{olderLabel}
				</span>
			</button>
		{/if}

		<div
			bind:this={trackEl}
			class="absolute inset-x-0"
			style:top={`${trackTop}px`}
			style:height={`${trackHeight}px`}
		>
			{#each segments as segment (segment.sequence)}
				{@const current =
					segments.length > 1 && segment.sequence === currentSequence}
				<button
					type="button"
					class="group pointer-events-auto absolute right-[2px] z-10 flex w-6 justify-center outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-brand/35"
					style:top={`${segment.top}px`}
					style:height={`${Math.max(6, segment.height)}px`}
					aria-label={m.turnrail_jump_turn({ n: segment.sequence }, { locale })}
					aria-current={current ? "location" : undefined}
					onfocus={() => openNavigatorFor(segment.sequence)}
					onmouseenter={() => openNavigatorFor(segment.sequence)}
					onclick={() => jump(segment.sequence)}
				>
					<span
						class={`pointer-events-none block rounded-full transition-[width,opacity,background-color] duration-150 ${current ? "w-1 bg-brand" : `w-1 opacity-50 group-hover:w-1.5 group-hover:opacity-100 ${statusClass(turnBySequence.get(segment.sequence)?.status)}`}`}
						style:height={`${segment.height}px`}
					></span>
				</button>
			{/each}
			{#if thumb}
				<div
					class={`pointer-events-auto absolute right-[7px] z-20 w-3.5 cursor-grab rounded-full border transition-[background-color,border-color] duration-150 active:cursor-grabbing ${dragging ? "border-text-tertiary/40 bg-text-placeholder/25" : "border-border-subtle bg-text-placeholder/10 hover:border-text-tertiary/30 hover:bg-text-placeholder/20"}`}
					style:top="0"
					style:height={`${thumb.height}px`}
					style:transform={`translateY(${thumb.top}px)`}
					role="presentation"
					onpointerdown={startDrag}
					onpointermove={moveDrag}
					onpointerup={endDrag}
					onlostpointercapture={endDrag}
					onmouseenter={() => {
						if (currentSequence != null) openNavigatorFor(currentSequence);
					}}
				></div>
			{/if}
		</div>

		{#if showNewer}
			<button
				type="button"
				class="group pointer-events-auto absolute bottom-0.5 right-[2px] flex h-6 w-6 items-center justify-center"
				aria-label={newerLabel}
				onclick={showNewerTurns}
			>
				{#if loadingNewer}
					<Loader2 class="h-3 w-3 animate-spin text-text-tertiary" />
				{:else}
					<span class="absolute bottom-1 h-1 w-1 rounded-full bg-text-placeholder/25"></span>
					<span class="absolute bottom-2.5 h-1 w-1 rounded-full bg-text-placeholder/45"></span>
					<span class="absolute bottom-4 h-1 w-1 rounded-full bg-text-placeholder/70"></span>
				{/if}
				<span class="pointer-events-none absolute right-7 hidden whitespace-nowrap rounded-md border border-border-subtle bg-bg-primary px-2 py-1 text-[10px] text-text-tertiary shadow-[0_6px_20px_rgba(0,0,0,0.18)] group-hover:block">
					{newerLabel}
				</span>
			</button>
		{/if}

		{#if navigatorOpen && !dragging}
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
					{turns}
					currentSequence={navigatorSequence}
					{hasMoreOlder}
					{hasMoreNewer}
					{loadingOlder}
					{loadingNewer}
					onJump={jump}
					{onLoadOlder}
					{onLoadNewer}
				/>
			</div>
		{/if}
	</div>
{/if}
