<script lang="ts">
import { ArrowUp, Square } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { DURATION_STANDARD } from "#lib/motion.ts";

const {
	label,
	disabled = false,
	loading = false,
	stop = false,
	submission = 0,
	buttonType = "submit",
	onclick,
}: {
	label: string;
	disabled?: boolean;
	loading?: boolean;
	stop?: boolean;
	submission?: number;
	buttonType?: "button" | "submit";
	onclick?: (event: MouseEvent) => void;
} = $props();

let showSpinner = $state(false);
$effect(() => {
	if (!loading) return;
	const timer = setTimeout(() => (showSpinner = true), DURATION_STANDARD);
	return () => {
		clearTimeout(timer);
		showSpinner = false;
	};
});
</script>

<button
	type={stop ? "button" : buttonType}
	{disabled}
	data-stop={stop || undefined}
	class={`composer-submit primary-key flex h-9 w-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:bg-bg-hover-strong disabled:text-text-disabled ${stop ? "bg-text-primary text-bg-primary hover:bg-text-secondary" : "bg-brand text-brand-contrast-fg hover:bg-brand-hover"}`}
	title={label}
	aria-label={label}
	aria-busy={loading}
	{onclick}
>
	{#if submission}
		{#key submission}<span class="submit-feedback hidden" aria-hidden="true"></span>{/key}
	{/if}
	{#if loading && showSpinner}
		<Spinner class="h-4 w-4" />
	{:else}
		<span class="grid size-4 place-items-center" aria-hidden="true">
			<ArrowUp class="submit-arrow col-start-1 row-start-1 size-4 transition-opacity {stop ? 'opacity-0' : ''}" />
			<Square class="col-start-1 row-start-1 size-3.5 fill-current transition-opacity {stop ? '' : 'opacity-0'}" />
		</span>
	{/if}
</button>
