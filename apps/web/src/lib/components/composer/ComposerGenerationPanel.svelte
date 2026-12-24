<script lang="ts">
import { ChevronLeft } from "lucide-svelte";
import { onMount } from "svelte";
import GenerationModelList from "#lib/components/generation/GenerationModelList.svelte";
import GenerationSettingsPanel from "#lib/components/generation/GenerationSettingsPanel.svelte";
import type { GenerationEstimate } from "#lib/generation/generation-estimate.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { billingQuotasStore } from "#lib/stores/billing-quotas.svelte.ts";
import type { ComposerGeneration } from "./composer-generation.ts";

const {
	generation,
	estimate,
}: { generation: ComposerGeneration; estimate?: GenerationEstimate } = $props();

const locale = $derived(getLocale());
let browsing = $state(false);
const model = $derived(generation.model);

onMount(() => {
	if (!model) generation.load();
	else if (model.quota) billingQuotasStore.refresh();
});

function browse() {
	browsing = true;
	generation.load();
}

function select(modelId: string) {
	generation.select(modelId);
	browsing = false;
}
</script>

{#if browsing || !model}
	<div class="flex min-h-0 flex-1 flex-col">
		{#if model}
			<button type="button" class="flex h-10 shrink-0 items-center gap-1.5 px-3 text-[13px] font-medium text-text-primary" onclick={() => (browsing = false)}>
				<ChevronLeft class="h-4 w-4 text-text-tertiary" />
				{m.generation_model_title({}, { locale })}
			</button>
		{/if}
		<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
			<GenerationModelList
				models={generation.models}
				currentModelId={model?.model ?? null}
				loading={generation.loading}
				loaded={generation.loaded}
				error={generation.error}
				unavailableReason={generation.unavailableReason}
				onSelect={select}
				onRetry={generation.load}
			/>
		</div>
	</div>
{:else}
	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pb-3.5 pt-3">
		<GenerationSettingsPanel
			{model}
			parameters={generation.parameters}
			count={generation.count}
			customized={generation.customized}
			{estimate}
			onchange={generation.setParameter}
			oncount={generation.setCount}
			onreset={generation.reset}
			onchangemodel={browse}
		/>
	</div>
{/if}
