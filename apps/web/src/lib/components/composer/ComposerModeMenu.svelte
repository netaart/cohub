<script lang="ts">
import { Check } from "lucide-svelte";
import type { ComposerMode } from "#lib/composer-mode.ts";

type Props = {
	items: readonly ComposerMode[];
	current: ComposerMode;
	label: (mode: ComposerMode) => string;
	ariaLabel: string;
	selectedIndex?: number;
	class?: string;
	onselect: (mode: ComposerMode) => void;
	onhighlight?: (index: number) => void;
};

let {
	items,
	current,
	label,
	ariaLabel,
	selectedIndex = -1,
	class: className = "",
	onselect,
	onhighlight,
}: Props = $props();
</script>

<div
	class={`menu-surface z-40 w-36 overflow-hidden p-1 ${className}`}
	role="listbox"
	tabindex="-1"
	aria-label={ariaLabel}
>
	{#each items as item, index (item)}
		{@const active = index === selectedIndex}
		<button
			type="button"
			class={`flex min-h-10 w-full items-center gap-2 rounded px-2 text-left text-[12px] transition-colors hover:bg-bg-hover ${active ? "bg-bg-hover" : ""} ${current === item || active ? "text-text-primary" : "text-text-secondary"}`}
			role="option"
			aria-selected={active}
			onpointerdown={(event) => event.preventDefault()}
			onpointermove={() => {
				if (index !== selectedIndex) onhighlight?.(index);
			}}
			onclick={() => onselect(item)}
		>
			<span class="flex-1">{label(item)}</span>
			{#if current === item}<Check class="h-3.5 w-3.5 text-brand" />{/if}
		</button>
	{/each}
</div>
