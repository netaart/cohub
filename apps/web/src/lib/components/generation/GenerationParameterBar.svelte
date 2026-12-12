<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import { SlidersHorizontal } from "lucide-svelte";
import { floatNear, portal } from "#lib/actions/portal.ts";
import ComposerSelect from "#lib/components/composer/ComposerSelect.svelte";
import {
	advancedGenerationParameters,
	featuredGenerationParameters,
	parseGenerationParameterChoice,
} from "#lib/generation/generation-parameters.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import GenerationParameterFields from "./GenerationParameterFields.svelte";

const {
	model,
	parameters,
	disabled = false,
	onchange,
}: {
	model: PublicGenerationDeclaration;
	parameters: Readonly<Record<string, unknown>>;
	disabled?: boolean;
	onchange: (name: string, value: unknown) => void;
} = $props();

const locale = $derived(getLocale());
const featured = $derived(featuredGenerationParameters(model, parameters));
const advanced = $derived(advancedGenerationParameters(model, parameters));

let open = $state(false);
let anchor = $state<HTMLButtonElement | null>(null);

function auto(name: string) {
	return name === "operation"
		? m.board_auto({}, { locale })
		: `${name.replaceAll("_", " ")} · ${m.board_auto({}, { locale })}`;
}
</script>

<div class="flex min-w-0 shrink-[100] items-center gap-1">
	{#if featured.length > 0}
		<div class="parameter-strip flex min-w-0 items-center gap-1 overflow-x-auto">
			{#each featured as parameter (parameter.name)}
				<ComposerSelect
					value={parameter.value}
					options={[
						...(parameter.spec.default === undefined ? [{ value: "", label: auto(parameter.name) }] : []),
						...parameter.choices,
					]}
					ariaLabel={parameter.name.replaceAll("_", " ")}
					title={parameter.spec.description ?? parameter.name.replaceAll("_", " ")}
					{disabled}
					onchange={(value) => onchange(parameter.name, parseGenerationParameterChoice(parameter.spec, value))}
				/>
			{/each}
		</div>
	{/if}
	{#if advanced.length > 0}
		<button
			bind:this={anchor}
			type="button"
			class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50"
			class:bg-bg-hover={open}
			{disabled}
			title={m.generation_more_settings({}, { locale })}
			aria-label={m.generation_more_settings({}, { locale })}
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			<SlidersHorizontal class="h-3.5 w-3.5" />
		</button>
	{/if}
</div>

{#if open}
	<button use:portal type="button" class="fixed inset-0 z-[119] cursor-default" aria-hidden="true" tabindex="-1" onclick={() => (open = false)}></button>
	<div
		class="parameter-popover"
		role="dialog"
		aria-label={m.generation_more_settings({}, { locale })}
		tabindex="-1"
		use:floatNear={{ getAnchor: () => anchor, placement: "top-start", gap: 6 }}
		onkeydown={(event) => {
			if (event.key === "Escape") open = false;
		}}
	>
		<GenerationParameterFields entries={advanced} {parameters} {onchange} />
	</div>
{/if}

<style>
	.parameter-strip {
		scrollbar-width: none;
	}
	.parameter-strip::-webkit-scrollbar {
		display: none;
	}
	.parameter-popover {
		width: min(300px, calc(100vw - 16px));
		max-height: min(320px, 50vh);
		overflow-y: auto;
		overscroll-behavior: contain;
		border: 1px solid var(--border-subtle);
		border-radius: 8px;
		background: var(--bg-elevated);
		padding: 5px;
		box-shadow: 0 12px 28px color-mix(in srgb, var(--overlay-scrim-strong) 22%, transparent);
	}
</style>
