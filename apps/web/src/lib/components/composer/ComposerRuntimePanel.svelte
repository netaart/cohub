<script lang="ts">
import {
	type HarnessKind,
	harnessLabel,
	isApprovalMode,
	isLocalHarness,
	type LocalHarness,
} from "@cohub/protocol/runtime";
import {
	Check,
	ChevronLeft,
	ChevronRight,
	SlidersHorizontal,
} from "lucide-svelte";
import { onMount, tick } from "svelte";
import { loadedCacheUserKey } from "#lib/cache/keys.ts";
import ModelSelectorList from "#lib/components/ModelSelectorList.svelte";
import UsageLimitsMeter from "#lib/components/UsageLimitsMeter.svelte";
import { localHarnessOptions } from "#lib/features/space/runtime-status-view.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	type LocalModelSelection,
	toLocalModelCatalog,
} from "#lib/model-catalog.ts";
import { m } from "#lib/paraglide/messages.js";
import { modelPinsKey } from "#lib/stores/model-pins.ts";
import ComposerSelect from "./ComposerSelect.svelte";
import HarnessIcon from "./HarnessIcon.svelte";
import {
	approvalIcons,
	approvalLabel,
	approvalMenuOptions,
	type CloudModels,
	type ComposerRuntime,
	type ModelListProps,
} from "./runtime-picker.ts";

const {
	runtime,
	cloud,
	agent = false,
	onclose,
}: {
	runtime: ComposerRuntime;
	cloud: Pick<CloudModels, "list" | "onOpen">;
	agent?: boolean;
	onclose: () => void;
} = $props();

const locale = $derived(getLocale());
const catalogFor = (harness: LocalHarness) =>
	toLocalModelCatalog(
		runtime.models.filter((model) => model.harness === harness),
	);

const harness = $derived(runtime.harness);
const options = $derived(
	localHarnessOptions(runtime.harnesses, runtime.online),
);
const showTabs = $derived(agent && (runtime.local || harness !== "cohub"));

let tabList = $state<HTMLDivElement | null>(null);
let preview = $state<HarnessKind>("cohub");
const refreshed = new Set<LocalHarness>();
const availability = $derived(
	options.find((option) => option.harness === preview)?.availability,
);
const previewModel = $derived(
	isLocalHarness(preview) ? runtime.modelFor(preview) : null,
);
const list = $derived.by((): ModelListProps => {
	if (!isLocalHarness(preview)) return cloud.list;
	const ready = availability === "ready";
	return {
		models: ready ? catalogFor(preview) : [],
		currentModel: previewModel,
		currentThinkingLevel: previewModel?.thinkingLevel ?? null,
		currentServiceTier: previewModel?.serviceTier ?? null,
		emptyText: !runtime.online
			? m.runtime_models_offline({}, { locale })
			: availability === "missing"
				? m.runtime_models_not_installed(
						{ harness: harnessLabel(preview) },
						{ locale },
					)
				: m.runtime_models_empty(
						{ harness: harnessLabel(preview) },
						{ locale },
					),
		emptyAction: ready
			? {
					label: m.runtime_model_inherit({}, { locale }),
					onclick: () => commit(preview),
				}
			: undefined,
	};
});
const previewApproval = $derived(
	isLocalHarness(preview) ? runtime.approvalFor(preview) : null,
);
const showApproval = $derived(
	Boolean(previewApproval?.modes.length || previewApproval?.mode),
);
const previewLimits = $derived(
	isLocalHarness(preview) ? runtime.limitsFor(preview) : [],
);
const selectedApproval = $derived(previewApproval?.mode ?? "inherit");
const showLimits = $derived(
	agent &&
		preview === "cohub" &&
		Boolean(cloud.list.onGenerationPolicyModeChange),
);
const limitsValue = $derived(
	cloud.list.generationPolicyMode === "limited"
		? `${m.model_selector_generation_limited({}, { locale })} · ${cloud.list.selectedGenerationModels?.size ?? 0}`
		: m.model_selector_generation_auto({}, { locale }),
);
let editingLimits = $state(false);
const SelectedApprovalIcon = $derived(approvalIcons[selectedApproval]);

onMount(() => {
	previewHarness(harness);
	void tick().then(() =>
		tabList
			?.querySelector("[aria-selected='true']")
			?.scrollIntoView({ block: "nearest", inline: "nearest" }),
	);
});

function previewHarness(next: HarnessKind) {
	preview = next;
	if (isLocalHarness(next)) {
		if (refreshed.has(next)) return;
		refreshed.add(next);
		runtime.refresh(next);
	} else cloud.onOpen?.();
}

function commit(next: HarnessKind, model?: LocalModelSelection) {
	runtime.select(next, model);
	onclose();
}

function choose(
	selected: Omit<LocalModelSelection, "serviceTier"> & {
		serviceTier?: string | null;
	},
) {
	if (!isLocalHarness(preview))
		return commit(preview, {
			provider: selected.provider,
			id: selected.id,
			...(selected.thinkingLevel
				? { thinkingLevel: selected.thinkingLevel }
				: {}),
		});
	const same =
		previewModel?.provider === selected.provider &&
		previewModel.id === selected.id;
	const {
		thinkingLevel = same ? previewModel.thinkingLevel : undefined,
		serviceTier = previewModel?.serviceTier,
		...rest
	} = selected;
	commit(preview, {
		...rest,
		...(thinkingLevel ? { thinkingLevel } : {}),
		...(serviceTier ? { serviceTier } : {}),
	});
}

function navigate(event: KeyboardEvent) {
	const delta =
		event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
	if (!delta || !(event.target as HTMLElement).closest("[role='tab']")) return;
	event.preventDefault();
	const tabs: HarnessKind[] = ["cohub", ...options.map((o) => o.harness)];
	const next =
		tabs[(tabs.indexOf(preview) + delta + tabs.length) % tabs.length];
	previewHarness(next);
	(event.currentTarget as HTMLElement)
		.querySelector<HTMLElement>(`[data-harness="${next}"]`)
		?.focus();
}
</script>

{#if editingLimits}
	<button type="button" class="back" onclick={() => (editingLimits = false)}>
		<ChevronLeft class="h-4 w-4 text-text-tertiary" />
		{m.model_selector_tab_generation({}, { locale })}
	</button>
	<div class="min-h-0 flex-1">
		<ModelSelectorList fill section="generation" onClose={onclose} onSelect={choose} {...cloud.list} />
	</div>
{:else}
<div class="min-h-0 flex-1">
	<ModelSelectorList fill onClose={onclose} onSelect={choose} catalogKey={preview} pinKey={modelPinsKey(loadedCacheUserKey(), preview)} header={showTabs ? tabs : undefined} {...list} />
</div>
{#if showLimits}
	<button type="button" class="row limits-row" onclick={() => (editingLimits = true)}>
		<span class="row-title"><SlidersHorizontal class="h-3.5 w-3.5 shrink-0" />{m.model_selector_tab_generation({}, { locale })}</span>
		<span class="flex items-center gap-1 text-text-secondary">{limitsValue}<ChevronRight class="h-3.5 w-3.5 text-text-tertiary" /></span>
	</button>
{/if}
{#if previewLimits.length}<div class="limits"><UsageLimitsMeter limits={previewLimits} {locale} /></div>{/if}
{#if showApproval}
	<div class="row">
		<span class="row-title"><SelectedApprovalIcon class="h-3.5 w-3.5 shrink-0" />{m.runtime_approval_mode({}, { locale })}</span>
		<ComposerSelect
			value={selectedApproval}
			options={approvalMenuOptions(previewApproval?.modes ?? [], selectedApproval).map(({ mode, disabled }) => ({ value: mode, label: approvalLabel(mode, locale), disabled }))}
			ariaLabel={m.runtime_approval_mode({}, { locale })}
			onchange={(mode) => {
				if (isLocalHarness(preview) && isApprovalMode(mode))
					runtime.setApproval(preview, mode);
			}}
		/>
	</div>
{/if}
{/if}

{#snippet tabs()}
	<div bind:this={tabList} class="tabs" role="tablist" tabindex="-1" aria-label={m.runtime_harness({}, { locale })} onkeydown={navigate}>
		<button type="button" class="tab-key tab" data-harness="cohub" role="tab" aria-selected={preview === "cohub"} aria-current={harness === "cohub" ? "true" : undefined} title={m.runtime_cloud_execution({}, { locale })} tabindex={preview === "cohub" ? 0 : -1} onclick={() => previewHarness("cohub")}>
			<HarnessIcon harness="cohub" size={14} />{harnessLabel("cohub")}
			{#if harness === "cohub"}<Check class="h-3 w-3 text-brand" />{/if}
		</button>
		<span class="divider" aria-hidden="true"></span>
		{#each options as option (option.harness)}
			{@const selected = option.harness === preview}
			<button type="button" class="tab-key tab" class:unavailable={option.availability !== "ready"} role="tab" data-harness={option.harness} aria-selected={selected} aria-label={harnessLabel(option.harness)} aria-current={option.harness === harness ? "true" : undefined} title={!runtime.online ? m.runtime_offline({}, { locale }) : option.availability === "missing" ? m.runtime_harness_not_installed({}, { locale }) : harnessLabel(option.harness)} tabindex={selected ? 0 : -1} onclick={() => previewHarness(option.harness)}>
				<HarnessIcon harness={option.harness} size={14} />
				{#if option.availability !== "missing"}{harnessLabel(option.harness)}{/if}
				{#if option.harness === harness}<Check class="h-3 w-3 text-brand" />{/if}
			</button>
		{/each}
	</div>
{/snippet}

<style>
.tabs { display: flex; flex-shrink: 0; align-items: center; gap: 2px; overflow-x: auto; padding: 8px 12px; border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent); scrollbar-width: none; --tab-key-selected-bg: var(--bg-hover-strong); }
.tab { position: relative; height: 32px; }
@media (min-width: 640px) { .tab { height: 28px; } }
.tab:focus-visible { outline: 2px solid var(--brand); outline-offset: -2px; }
.tab.unavailable { opacity: .55; }
.divider { width: 1px; height: 16px; flex-shrink: 0; margin: 0 6px; background: var(--border-subtle); }
.limits { flex-shrink: 0; max-height: 9rem; overflow-y: auto; overscroll-behavior: contain; padding: 10px 12px; border-top: 1px solid var(--border-subtle); }
.row { display: flex; flex-shrink: 0; align-items: center; justify-content: space-between; gap: 12px; min-height: 42px; padding: 6px 12px; border-top: 1px solid var(--border-subtle); font-size: 12px; }
.row-title { display: inline-flex; align-items: center; gap: 8px; color: var(--text-tertiary); }
.limits-row { width: 100%; text-align: left; transition: background-color 100ms; }
.limits-row:hover { background: var(--bg-hover); }
.limits-row:focus-visible { outline: 2px solid var(--brand); outline-offset: -2px; }
.back { display: flex; height: 40px; flex-shrink: 0; align-items: center; gap: 6px; padding: 0 12px; border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent); font-size: 13px; font-weight: 500; color: var(--text-primary); }
</style>
