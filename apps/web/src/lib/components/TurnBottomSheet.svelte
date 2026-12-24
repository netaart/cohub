<script lang="ts">
import type { SessionTurnIndexItem } from "@cohub/protocol/model";
import { untrack } from "svelte";
import { dismissOnBack } from "#lib/back-layers.svelte.ts";
import SessionSkyline from "#lib/components/SessionSkyline.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { overlay } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	formatCompactAbsoluteTime,
	formatFullAbsoluteTime,
} from "#lib/time-format.ts";
import {
	formatTurnNavPreview,
	formatTurnNavPreviewDisplay,
	getTurnNavAttachmentLabel,
	getTurnNavAuthorName,
	shouldShowTurnNavAuthors,
} from "#lib/turn-nav-preview.ts";

type Props = {
	open: boolean;
	turns: SessionTurnIndexItem[];
	currentSequence?: number | null;
	onClose?: () => void;
	onJump?: (sequence: number) => void;
};

let { open, turns, currentSequence = null, onClose, onJump }: Props = $props();

const locale = $derived(getLocale());

dismissOnBack(
	() => open,
	() => onClose?.(),
);

const showAuthors = $derived(shouldShowTurnNavAuthors(turns));

let listEl = $state<HTMLDivElement | null>(null);

$effect(() => {
	if (!open || !listEl) return;
	const list = listEl;
	const sequence = untrack(() => currentSequence);
	if (sequence == null) return;
	const frame = requestAnimationFrame(() => {
		list
			.querySelector<HTMLElement>(`[data-turn-sequence="${sequence}"]`)
			?.scrollIntoView({ block: "center" });
	});
	return () => cancelAnimationFrame(frame);
});

function jump(sequence: number) {
	onJump?.(sequence);
	onClose?.();
}

function statusTone(status: SessionTurnIndexItem["status"]) {
	if (status === "failed") return "text-error-soft";
	if (status === "running") return "text-info-soft";
	if (status === "interrupted") return "text-warning-soft";
	return "text-text-tertiary";
}
</script>

{#if open}
	<div class="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={m.bottom_sheet_aria({}, { locale })}>
		<button transition:overlay={{ drawer: true }} class="absolute inset-0 h-full w-full bg-overlay-scrim" aria-label={m.bottom_sheet_close({}, { locale })} onclick={onClose}></button>
		<div transition:overlay={{ kind: "sheet" }} class="absolute inset-x-0 bottom-0 flex max-h-[72dvh] flex-col rounded-t-2xl border-t border-border-subtle bg-bg-primary pb-safe shadow-[0_-12px_36px_rgba(0,0,0,0.28)]">
			<div class="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-border-subtle"></div>
			{#if turns.length > 1}
				<div class="shrink-0 border-b border-border-subtle/70 px-4 pb-3 pt-3">
					<SessionSkyline {turns} {currentSequence} height={40} onJump={jump} />
				</div>
			{/if}
			<div bind:this={listEl} class="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2">
				{#each turns as turn (`${turn.sequence}:${turn.id}`)}
					{@const fullPreview = formatTurnNavPreview(turn)}
					{@const preview = formatTurnNavPreviewDisplay(turn)}
					{@const attachmentLabel = getTurnNavAttachmentLabel(turn)}
					{@const timeLabel = formatCompactAbsoluteTime(turn.createdAt)}
					{@const fullTime = formatFullAbsoluteTime(turn.createdAt, { seconds: true })}
					{@const authorName = showAuthors ? getTurnNavAuthorName(turn) : null}
					<button
						type="button"
						class={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${turn.sequence === currentSequence ? 'bg-brand/10' : 'active:bg-bg-hover'}`}
						data-turn-sequence={turn.sequence}
						onclick={() => jump(turn.sequence)}
					>
						<div class={`mt-0.5 w-10 shrink-0 text-[11px] font-medium tabular-nums ${turn.sequence === currentSequence ? 'text-brand' : 'text-text-tertiary'}`}>#{turn.sequence}</div>
						<div class="min-w-0 flex-1">
							{#if preview}
								<div
									class="line-clamp-3 text-[13px] leading-relaxed text-text-primary"
									title={fullPreview !== preview ? fullPreview : undefined}
								>
									{preview}
								</div>
							{:else if !attachmentLabel}
								<div class="line-clamp-3 text-[13px] leading-relaxed text-text-placeholder">
									Empty message
								</div>
							{/if}
							<div class={`${preview || !attachmentLabel ? 'mt-1' : ''} flex min-w-0 flex-wrap items-center gap-x-1 text-[11px] ${statusTone(turn.status)}`}>
								{#if timeLabel}
									<span class="tabular-nums text-text-placeholder" title={fullTime || undefined}>{timeLabel}</span>
									<span class="text-text-placeholder">·</span>
								{/if}
								{#if attachmentLabel}
									<span class="text-text-placeholder">{attachmentLabel}</span>
									<span class="text-text-placeholder">·</span>
								{/if}
								{#if authorName}
									<span class="min-w-0 max-w-[9rem] truncate text-text-placeholder" title={authorName}>{authorName}</span>
									<span class="text-text-placeholder">·</span>
								{/if}
								<span>{turn.status}{turn.model ? ` · ${turn.model}` : ''}</span>
							</div>
						</div>
					</button>
				{/each}
			</div>
		</div>
	</div>
{/if}
