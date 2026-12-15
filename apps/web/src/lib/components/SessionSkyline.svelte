<script lang="ts">
import type { SessionTurnIndexItem } from "@cohub/protocol/model";
import { toIntlTag } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

type Props = {
	turns: SessionTurnIndexItem[];
	currentSequence?: number | null;
	height?: number;
	onJump?: (sequence: number) => void;
};

let { turns, currentSequence = null, height = 32, onJump }: Props = $props();

type Column = { first: number; last: number; tokens: number };

const MIN_COLUMN_PX = 3;
const FLOOR = 0.12;

const locale = $derived(getLocale());

let width = $state(0);
let hovered = $state<number | null>(null);

const columns = $derived.by<Column[]>(() => {
	if (width <= 0 || turns.length === 0) return [];
	const perColumn = Math.ceil(
		turns.length / Math.max(1, Math.floor(width / MIN_COLUMN_PX)),
	);
	const result: Column[] = [];
	for (let start = 0; start < turns.length; start += perColumn) {
		const end = Math.min(turns.length, start + perColumn);
		let tokens = 0;
		for (let i = start; i < end; i += 1)
			tokens += turns[i].totalUsage?.totalTokens ?? 0;
		result.push({
			first: turns[start].sequence,
			last: turns[end - 1].sequence,
			tokens,
		});
	}
	return result;
});

const levels = $derived.by(() => {
	const logs = columns.map((column) =>
		column.tokens > 0 ? Math.log10(column.tokens) : null,
	);
	const known = logs.filter((value): value is number => value != null);
	const low = Math.min(...known);
	const high = Math.max(...known);
	return logs.map((value) => {
		if (value == null) return FLOOR;
		if (high - low < 1e-6) return 0.6;
		return FLOOR + ((1 - FLOOR) * (value - low)) / (high - low);
	});
});

const slot = $derived(columns.length > 0 ? width / columns.length : 0);
const barWidth = $derived(slot > 6 ? slot * 0.62 : Math.max(1, slot - 1));
const currentIndex = $derived(
	currentSequence == null
		? -1
		: columns.findIndex(
				(column) =>
					column.first <= currentSequence && currentSequence <= column.last,
			),
);

const compact = $derived(
	new Intl.NumberFormat(toIntlTag(locale), {
		notation: "compact",
		maximumFractionDigits: 1,
	}),
);
const summary = $derived(
	m.turn_skyline_summary(
		{
			turns: new Intl.NumberFormat(toIntlTag(locale)).format(turns.length),
			tokens: compact.format(
				turns.reduce(
					(sum, turn) => sum + (turn.totalUsage?.totalTokens ?? 0),
					0,
				),
			),
		},
		{ locale },
	),
);
const hoveredLabel = $derived.by(() => {
	const column = hovered == null ? null : columns[hovered];
	if (!column) return "";
	return column.first === column.last
		? `#${column.first}`
		: `#${column.first}–${column.last}`;
});

function columnAt(event: PointerEvent | MouseEvent) {
	if (slot <= 0) return null;
	const x =
		event.clientX -
		(event.currentTarget as SVGElement).getBoundingClientRect().left;
	const index = Math.floor(x / slot);
	return index >= 0 && index < columns.length ? index : null;
}

function jumpAt(event: MouseEvent) {
	const index = columnAt(event);
	if (index != null) onJump?.(columns[index].first);
}
</script>

<div class="select-none" bind:clientWidth={width}>
	{#if width > 0}
		<svg
			{width}
			{height}
			viewBox={`0 0 ${width} ${height}`}
			class="block cursor-pointer"
			role="presentation"
			onpointermove={(event) => {
				hovered = columnAt(event);
			}}
			onpointerleave={() => {
				hovered = null;
			}}
			onclick={jumpAt}
		>
			{#each columns as column, index (column.first)}
				{@const barHeight = Math.max(2, levels[index] * height)}
				<rect
					x={index * slot + (slot - barWidth) / 2}
					y={height - barHeight}
					width={barWidth}
					height={barHeight}
					rx={Math.min(barWidth / 2, 1.5)}
					class={index === currentIndex
						? "fill-brand"
						: index === hovered
							? "fill-text-primary"
							: "fill-text-tertiary/60"}
				/>
			{/each}
		</svg>
	{/if}
	<div class="mt-1.5 flex items-center justify-between gap-2 text-[11px] leading-none tabular-nums text-text-placeholder">
		<span class="truncate">{summary}</span>
		<span class="shrink-0 font-mono">{hoveredLabel}</span>
	</div>
</div>
