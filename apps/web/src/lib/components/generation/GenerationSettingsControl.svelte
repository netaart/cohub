<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import { LoaderCircle } from "lucide-svelte";
import { floatNear, portal } from "#lib/actions/portal.ts";
import { minuteClock } from "#lib/clock.svelte.ts";
import OfferBadge from "#lib/components/pricing/OfferBadge.svelte";
import Sheet from "#lib/components/Sheet.svelte";
import { featuredGenerationParameters } from "#lib/generation/generation-parameters.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useNarrowShell } from "#lib/layout/compact-shell.svelte.ts";
import { liveOffer } from "#lib/model-pricing.ts";
import { m } from "#lib/paraglide/messages.js";
import { billingQuotasStore } from "#lib/stores/billing-quotas.svelte.ts";
import AspectRatioIcon from "./AspectRatioIcon.svelte";
import GenerationSettingsPanel from "./GenerationSettingsPanel.svelte";
import { generationRatioValue } from "./generation-labels.ts";

const {
	model,
	loading = false,
	parameters,
	customized,
	disabled = false,
	onchange,
	onreset,
	onchangemodel,
}: {
	model: PublicGenerationDeclaration | null;
	loading?: boolean;
	parameters: Readonly<Record<string, unknown>>;
	customized?: boolean;
	disabled?: boolean;
	onchange: (name: string, value: unknown) => void;
	onreset: () => void;
	onchangemodel: () => void;
} = $props();

const SUMMARY_VALUES = 2;

const locale = $derived(getLocale());
const narrow = $derived(useNarrowShell());
const title = $derived(
	model ? model.title?.trim() || model.model : m.composer_model({}, { locale }),
);
const summary = $derived.by(() => {
	if (!model) return [];
	return featuredGenerationParameters(model, parameters)
		.filter((parameter) => parameter.name !== "operation" && parameter.value)
		.filter(
			(parameter, index) =>
				index === 0 || parameters[parameter.name] !== undefined,
		)
		.slice(0, SUMMARY_VALUES)
		.map((parameter) => ({
			name: parameter.name,
			label:
				parameter.choices.find((choice) => choice.value === parameter.value)
					?.label ?? parameter.value,
			ratio: generationRatioValue(parameter.name, parameter.value),
		}));
});
const offer = $derived(model ? liveOffer(model.offer, minuteClock.now) : null);

let open = $state(false);
let anchor = $state<HTMLButtonElement | null>(null);

$effect(() => {
	if (!model || disabled) open = false;
});

// Capture so Escape closes the panel before hosts treat it as "close the composer".
$effect(() => {
	if (!open) return;
	const onKeydown = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		event.preventDefault();
		open = false;
		anchor?.focus();
	};
	window.addEventListener("keydown", onKeydown, true);
	return () => window.removeEventListener("keydown", onKeydown, true);
});

function toggle() {
	if (!model) return onchangemodel();
	open = !open;
	if (open && model.quota) billingQuotasStore.refresh();
}

function changeModel() {
	open = false;
	onchangemodel();
}
</script>

<button
	bind:this={anchor}
	type="button"
	class="group flex h-7 min-w-0 max-w-[min(100%,19rem)] shrink items-center gap-1 overflow-hidden rounded-full border border-border-subtle px-2.5 text-[11px] leading-none text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50"
	class:bg-bg-hover={open}
	{disabled}
	aria-label={[m.generation_settings({}, { locale }), title, ...summary.map((item) => item.label)].join(" · ")}
	aria-haspopup="dialog"
	aria-expanded={open}
	onclick={toggle}
>
	{#if loading && !model}<LoaderCircle class="h-3 w-3 shrink-0 animate-spin" />{/if}
	<span class="min-w-0 shrink truncate">{title}</span>
	{#if offer && !narrow}<OfferBadge {offer} />{/if}
	{#each summary as item (item.name)}
		<span class="flex shrink-0 items-center gap-1 text-text-tertiary transition-colors group-hover:text-text-secondary" aria-hidden="true">
			<span class="opacity-40">·</span>
			{#if item.ratio !== null}<AspectRatioIcon ratio={item.ratio} size={10} />{/if}
			<span class="tabular-nums">{item.label}</span>
		</span>
	{/each}
</button>

{#if open && model}
	{#if narrow}
		<Sheet open onClose={() => (open = false)}>
			<div class="px-5 pb-[calc(1.25rem+var(--safe-area-bottom))] pt-2">
				<GenerationSettingsPanel {model} {parameters} {customized} {onchange} {onreset} onchangemodel={changeModel} />
			</div>
		</Sheet>
	{:else}
		<button use:portal type="button" class="fixed inset-0 z-[119] cursor-default" aria-hidden="true" tabindex="-1" onclick={() => (open = false)}></button>
		<div
			class="settings-popover"
			role="dialog"
			aria-label={m.generation_settings({}, { locale })}
			tabindex="-1"
			use:floatNear={{ getAnchor: () => anchor, placement: "top-start", gap: 8 }}
		>
			<GenerationSettingsPanel {model} {parameters} {customized} {onchange} {onreset} onchangemodel={changeModel} />
		</div>
	{/if}
{/if}

<style>
	.settings-popover {
		width: min(352px, calc(100vw - 16px));
		max-height: min(560px, 70vh);
		overflow-y: auto;
		overscroll-behavior: contain;
		border: 1px solid var(--border-subtle);
		border-radius: 16px;
		background: var(--bg-content);
		padding: 12px 14px 14px;
		box-shadow: 0 20px 48px color-mix(in srgb, var(--overlay-scrim-strong) 32%, transparent);
	}
</style>
