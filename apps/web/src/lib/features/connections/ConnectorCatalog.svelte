<script lang="ts">
import type { Connector, ConnectorId } from "@neta-art/cohub";
import { Search } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ConnectorMark from "./ConnectorMark.svelte";
import {
	type ConnectorKind,
	connectorDescription,
	connectorKind,
	connectorKindLabel,
	connectorName,
} from "./connector-copy.ts";

const SEARCH_FROM = 8;

const {
	connectors,
	kind = null,
	pending = null,
	locale,
	onPick,
}: {
	connectors: Connector[];
	kind?: ConnectorKind | null;
	pending?: ConnectorId | null;
	locale: Locale;
	onPick: (connector: Connector) => void;
} = $props();

let query = $state("");

const shown = $derived(
	connectors.filter((connector) => !kind || connectorKind(connector) === kind),
);
const matches = $derived.by(() => {
	const needle = query.trim().toLowerCase();
	if (!needle) return shown;
	return shown.filter((connector) =>
		[
			connector.id,
			connectorName(connector.id, locale),
			connectorDescription(connector, locale),
			...connector.capabilities.map(({ id }) => id),
		].some((text) => text.toLowerCase().includes(needle)),
	);
});
const groups = $derived(
	(["bot", "account"] as const)
		.map((group) => ({
			group,
			items: matches.filter((connector) => connectorKind(connector) === group),
		}))
		.filter(({ items }) => items.length > 0),
);
</script>

<div class="flex flex-col gap-4">
	{#if shown.length >= SEARCH_FROM}
		<label class="flex h-9 items-center gap-2 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 focus-within:border-brand/50">
			<Search class="h-3.5 w-3.5 shrink-0 text-text-tertiary" />
			<input
				type="search"
				bind:value={query}
				placeholder={m.connections_search({}, { locale })}
				aria-label={m.connections_search({}, { locale })}
				class="min-w-0 flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-placeholder"
			/>
		</label>
	{/if}

	{#each groups as { group, items } (group)}
		<section>
			{#if !kind}
				<h3 class="px-1 pb-1 text-[12px] font-medium text-text-tertiary">{connectorKindLabel(group, locale)}</h3>
			{/if}
			<ul class="flex flex-col">
				{#each items as connector (connector.id)}
					<li>
						<button
							type="button"
							class="flex w-full items-center gap-3 rounded-[6px] px-2 py-2.5 text-left transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
							disabled={!connector.available || pending !== null}
							onclick={() => onPick(connector)}
						>
							<ConnectorMark connector={connector.id} class="h-9 w-9" />
							<span class="min-w-0 flex-1">
								<span class="block text-[13px] font-medium text-text-primary">{connectorName(connector.id, locale)}</span>
								<span class="mt-0.5 block text-[12px] leading-[18px] text-text-tertiary">
									{connector.available ? connectorDescription(connector, locale) : m.connections_unavailable({}, { locale })}
								</span>
							</span>
							{#if pending === connector.id}<Spinner class="shrink-0 text-[12px]" />{/if}
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p class="py-6 text-center text-[12px] text-text-tertiary">{m.connections_search_empty({}, { locale })}</p>
	{/each}
</div>
