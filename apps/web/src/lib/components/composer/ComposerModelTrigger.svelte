<script lang="ts">
import {
	ChevronDown,
	LoaderCircle,
	type Icon as LucideIcon,
} from "lucide-svelte";
import type { Snippet } from "svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

let {
	icon: Icon,
	label,
	meta = [],
	keepMetaVisible = false,
	ariaLabel,
	disabled = false,
	expanded,
	loading = false,
	leading,
	trailing,
	element = $bindable(null),
	onclick,
}: {
	icon?: typeof LucideIcon;
	label: string;
	/** Trailing facts; `brand` marks a price offer. */
	meta?: Array<string | { text: string; brand?: boolean }>;
	keepMetaVisible?: boolean;
	ariaLabel?: string;
	disabled?: boolean;
	expanded?: boolean;
	loading?: boolean;
	leading?: Snippet;
	trailing?: Snippet;
	element?: HTMLButtonElement | null;
	onclick: () => void;
} = $props();

const locale = $derived(getLocale());
const effectiveAriaLabel = $derived(
	ariaLabel ?? m.composer_model_label({ model: label }, { locale }),
);
</script>

<button
	bind:this={element}
	type="button"
	class="group flex h-7 min-w-0 max-w-[min(100%,19rem)] items-center gap-1 overflow-hidden rounded-lg px-2 text-[11px] leading-none text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary aria-expanded:bg-bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-50"
	{disabled}
	aria-label={effectiveAriaLabel}
	aria-haspopup="dialog"
	aria-expanded={expanded}
	{onclick}
>
	{#if loading}<LoaderCircle class="h-3 w-3 shrink-0 animate-spin" />{/if}
	{#if Icon}<Icon class="h-3.5 w-3.5 shrink-0" />{/if}
	{@render leading?.()}
	<span class="min-w-0 shrink truncate text-text-tertiary transition-colors group-hover:text-text-secondary">
		{label}
	</span>
	{#each meta as item}
		{@const text = typeof item === "string" ? item : item.text}
		{@const brand = typeof item !== "string" && item.brand}
		<span class={`flex min-w-0 max-w-[6.5rem] ${keepMetaVisible || brand ? "shrink-0" : "shrink-[3]"} items-baseline gap-0.5 text-[10px] leading-none text-text-placeholder/80 transition-colors group-hover:text-text-placeholder`} aria-hidden="true">
			<span class="shrink-0 opacity-40">·</span>
			<span class={`min-w-0 truncate tabular-nums ${brand ? "text-brand" : ""}`}>{text}</span>
		</span>
	{/each}
	{@render trailing?.()}
	<ChevronDown class="h-3 w-3 shrink-0 opacity-40 transition-opacity group-hover:opacity-65" />
</button>
