<script lang="ts">
import {
	type Icon as LucideIcon,
	MessageCircle,
	PenLine,
	Sparkles,
	X,
} from "lucide-svelte";
import Dialog from "#lib/components/Dialog.svelte";
import { COMPOSER_MODES, type ComposerMode } from "#lib/composer-mode.ts";
import type { GenerationEstimate } from "#lib/generation/generation-estimate.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { useNarrowShell } from "#lib/layout/compact-shell.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import ComposerGenerationPanel from "./ComposerGenerationPanel.svelte";
import ComposerGenerationTrigger from "./ComposerGenerationTrigger.svelte";
import ComposerModelTrigger from "./ComposerModelTrigger.svelte";
import ComposerRuntimePanel from "./ComposerRuntimePanel.svelte";
import ComposerRuntimeTrigger from "./ComposerRuntimeTrigger.svelte";
import type { ComposerGeneration } from "./composer-generation.ts";
import type { CloudModels, ComposerRuntime } from "./runtime-picker.ts";

let {
	mode,
	modeLabel,
	onmodechange,
	runtime,
	cloud,
	generation,
	estimate,
	disabled = false,
	open = $bindable(false),
}: {
	mode: ComposerMode;
	modeLabel: (mode: ComposerMode) => string;
	onmodechange?: (mode: ComposerMode) => void;
	runtime?: ComposerRuntime;
	cloud?: CloudModels;
	generation?: ComposerGeneration;
	estimate?: GenerationEstimate;
	disabled?: boolean;
	open?: boolean;
} = $props();

const MODE_ICONS: Partial<Record<ComposerMode, typeof LucideIcon>> = {
	chat: MessageCircle,
	generate: Sparkles,
	note: PenLine,
};

const locale = $derived(getLocale());
const narrow = $derived(useNarrowShell());
const icon = $derived(MODE_ICONS[mode]);
const llm = $derived(mode === "agent" || mode === "chat");
const hasPanel = $derived(
	(llm && runtime && cloud) || (mode === "generate" && generation),
);
const fullSize = $derived(hasPanel || mode === "note");

let trigger = $state<HTMLButtonElement | null>(null);
let panel = $state<HTMLDivElement | null>(null);

$effect(() => {
	if (disabled || (!hasPanel && !onmodechange)) open = false;
});

$effect(() => {
	if (!open) return;
	const onKeydown = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		if (isComposingKeyboardEvent(event)) return;
		if (panel?.contains(event.target as Node)) return;
		event.preventDefault();
		close();
	};
	window.addEventListener("keydown", onKeydown, true);
	return () => window.removeEventListener("keydown", onKeydown, true);
});

function close() {
	open = false;
	trigger?.focus();
}

function toggle() {
	open = !open;
}

function chooseMode(next: ComposerMode) {
	if (next !== mode) onmodechange?.(next);
}

function onPanelKeydown(event: KeyboardEvent) {
	if (event.key !== "Escape" || event.defaultPrevented) return;
	if (isComposingKeyboardEvent(event)) return;
	event.preventDefault();
	event.stopPropagation();
	close();
}
</script>

{#if llm && runtime && cloud}
	<ComposerRuntimeTrigger bind:element={trigger} {runtime} {cloud} {icon} {disabled} expanded={open} onclick={toggle} />
{:else if mode === "generate" && generation}
	<ComposerGenerationTrigger bind:element={trigger} {generation} {estimate} {icon} {disabled} expanded={open} onclick={toggle} />
{:else if onmodechange}
	<ComposerModelTrigger bind:element={trigger} {icon} label={modeLabel(mode)} ariaLabel={m.composer_mode_current({ mode: modeLabel(mode) }, { locale })} {disabled} expanded={open} onclick={toggle} />
{/if}

<Dialog {open} onClose={close} scrollable={false} maxWidth={fullSize ? "540px" : "360px"} height={fullSize ? "min(70vh, 520px)" : undefined}>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div bind:this={panel} class="flex h-full min-h-0 flex-col" onkeydown={onPanelKeydown}>
		<div class="header" class:roomy={narrow}>
			{#if onmodechange}
				<div class="modes" role="group" aria-label={m.composer_mode({}, { locale })}>
					{#each COMPOSER_MODES as item (item)}
						<button type="button" class="tab-key mode" aria-pressed={item === mode} onclick={() => chooseMode(item)}>{modeLabel(item)}</button>
					{/each}
				</div>
			{/if}
			<button type="button" class="icon-key close" title={m.dialog_close({}, { locale })} aria-label={m.dialog_close({}, { locale })} onclick={close}>
				<X class="h-3.5 w-3.5" />
			</button>
		</div>
		{#if llm && runtime && cloud}
			{#key mode}<ComposerRuntimePanel {runtime} {cloud} agent={mode === "agent"} onclose={close} />{/key}
		{:else if mode === "generate" && generation}
			<ComposerGenerationPanel {generation} {estimate} />
		{:else if mode === "note"}
			<div class="note">
				<PenLine class="h-5 w-5" />
				<p>{m.composer_note_description({}, { locale })}</p>
			</div>
		{/if}
	</div>
</Dialog>

<style>
	.header {
		display: flex;
		flex-shrink: 0;
		align-items: center;
		gap: 8px;
		padding: 6px 8px 6px 10px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.modes {
		display: flex;
		min-width: 0;
		flex: 1;
		align-items: center;
		gap: 4px;
	}
	.mode {
		height: 26px;
		font-size: 12px;
	}
	.mode:not([aria-pressed="true"]) {
		color: var(--text-placeholder);
	}
	.mode:not([aria-pressed="true"]):hover {
		color: var(--text-secondary);
	}
	.mode:focus-visible,
	.close:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: -2px;
	}
	.close {
		display: flex;
		width: 24px;
		height: 24px;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		margin-left: auto;
		border-radius: 4px;
		color: var(--text-tertiary);
		transition: background-color 100ms, color 100ms;
	}
	.close:hover {
		background: var(--bg-hover);
		color: var(--text-secondary);
	}
	.note {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 24px;
		color: var(--text-tertiary);
		font-size: 13px;
		text-align: center;
	}
	.roomy {
		padding: 4px 12px;
	}
	.roomy .modes {
		gap: 12px;
	}
	.roomy .mode {
		height: 40px;
		font-size: 14px;
	}
</style>
