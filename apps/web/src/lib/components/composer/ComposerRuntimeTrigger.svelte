<script lang="ts">
import { harnessLabel, isLocalHarness } from "@cohub/protocol/runtime";
import type { Icon as LucideIcon } from "lucide-svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	formatThinkingLevelShort,
	isFastServiceTier,
	toLocalModelCatalog,
} from "#lib/model-catalog.ts";
import { m } from "#lib/paraglide/messages.js";
import ComposerModelTrigger from "./ComposerModelTrigger.svelte";
import HarnessIcon from "./HarnessIcon.svelte";
import {
	approvalIcons,
	approvalLabel,
	type CloudModels,
	type ComposerRuntime,
} from "./runtime-picker.ts";

let {
	runtime,
	cloud,
	icon,
	disabled = false,
	expanded = false,
	element = $bindable(null),
	onclick,
}: {
	runtime: ComposerRuntime;
	cloud: Pick<CloudModels, "label" | "ariaLabel" | "meta">;
	icon?: typeof LucideIcon;
	disabled?: boolean;
	expanded?: boolean;
	element?: HTMLButtonElement | null;
	onclick: () => void;
} = $props();

const locale = $derived(getLocale());
const harness = $derived(runtime.harness);
const localModel = $derived(runtime.model);
const localMeta = $derived.by(() => {
	if (!localModel || !isLocalHarness(harness)) return [];
	const catalog = toLocalModelCatalog(
		runtime.models.filter((model) => model.harness === harness),
	);
	const item = catalog.find(
		(entry) =>
			entry.provider === localModel.provider && entry.id === localModel.id,
	);
	return [
		localModel.thinkingLevel
			? formatThinkingLevelShort(localModel.thinkingLevel)
			: null,
		isFastServiceTier(item, localModel.serviceTier)
			? m.model_selector_fast({}, { locale })
			: null,
	].filter((value): value is string => Boolean(value));
});
const shownApproval = $derived(
	runtime.approvalMode !== "inherit" ? runtime.approvalMode : null,
);
const showHarness = $derived(runtime.local || harness !== "cohub");
const label = $derived(
	harness === "cohub"
		? cloud.label
		: (localModel?.name ?? localModel?.id ?? harnessLabel(harness)),
);
const ariaLabel = $derived(
	[
		showHarness
			? `${m.runtime_harness({}, { locale })}: ${harnessLabel(harness)}`
			: null,
		harness === "cohub"
			? cloud.ariaLabel
			: localModel
				? `${m.runtime_model({}, { locale })}: ${label}`
				: null,
		shownApproval
			? `${m.runtime_approval_mode({}, { locale })}: ${approvalLabel(shownApproval, locale)}`
			: null,
		isLocalHarness(harness) && !runtime.online
			? m.runtime_offline({}, { locale })
			: null,
	]
		.filter(Boolean)
		.join(", "),
);
</script>

<ComposerModelTrigger bind:element {icon} {label} meta={harness === "cohub" ? cloud.meta : localMeta} keepMetaVisible {ariaLabel} {disabled} {expanded} {onclick}>
	{#snippet leading()}{#if harness !== "cohub"}<HarnessIcon {harness} size={14} />{/if}{/snippet}
	{#snippet trailing()}
		{#if shownApproval}
			{@const Icon = approvalIcons[shownApproval]}
			<Icon class="h-3 w-3 shrink-0" />
			<span class="approval-label">{approvalLabel(shownApproval, locale)}</span>
		{/if}
		{#if isLocalHarness(harness) && !runtime.online}<span class="offline-dot"></span>{/if}
	{/snippet}
</ComposerModelTrigger>

<style>
.offline-dot { width: 5px; height: 5px; flex-shrink: 0; border-radius: 50%; background: var(--color-warning); }
.approval-label { flex-shrink: 0; }
@media (max-width: 639px) { .approval-label { display: none; } }
</style>
