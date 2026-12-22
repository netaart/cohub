<script lang="ts">
import { ExternalLink } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import CopyCommand from "./CopyCommand.svelte";

const { name, locale }: { name: string; locale: Locale } = $props();
let open = $state(false);
let loading = $state(false);
let failed = $state(false);
let links = $state<{ port: number; url: string }[]>([]);

$effect(() => {
	if (!open) return;
	const machine = name;
	let active = true;
	let refresh: ReturnType<typeof setTimeout>;
	loading = true;
	async function load() {
		failed = false;
		try {
			const { ports } = await sdk.machines.ports(machine);
			if (!active) return;
			links = ports;
			const first = ports[0];
			if (first)
				refresh = setTimeout(load, Math.max(30, first.expiresIn - 60) * 1000);
		} catch {
			if (active) failed = true;
		} finally {
			if (active) loading = false;
		}
	}
	links = [];
	void load();
	return () => {
		active = false;
		clearTimeout(refresh);
	};
});
</script>

<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-expanded={open} onclick={() => (open = !open)}>
	{#if loading}<Spinner class="text-[12px]" />{/if}{m.machines_ports({}, { locale })}
</button>
{#if open && !loading}
	<div class="order-last mt-1 flex min-w-0 basis-full flex-wrap items-center gap-2" aria-live="polite">
		{#if failed}
			<p class="text-[12px] text-error-soft">{m.machines_ports_failed({}, { locale })}</p>
		{:else if !links.length}
			<p class="text-[12px] text-text-secondary">{m.machines_ports_allow({ name }, { locale })}</p>
			<div class="w-full"><CopyCommand command="cohub machine allow-port 5173" {locale} /></div>
		{:else}
			{#each links as link (link.port)}
				<a class="secondary-key h-10 gap-1.5 px-3 font-mono text-[12px] sm:h-8" href={link.url} target="_blank" rel="noopener noreferrer">:{link.port}<ExternalLink class="h-3.5 w-3.5" aria-hidden="true" /></a>
			{/each}
		{/if}
	</div>
{/if}
