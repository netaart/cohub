<script lang="ts">
import type { SessionHookSettings, SessionRecord } from "@neta-art/cohub";
import { ChevronDown } from "lucide-svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

let { session }: { session: SessionRecord } = $props();
const locale = $derived(getLocale());
const client = $derived(sdk.space(session.spaceId).session(session.id));
let items = $state.raw<SessionHookSettings[]>([]);
let busy = $state(false);
let confirming = $state<string | null>(null);
let failure = $state<"read" | "clear" | null>(null);

async function refresh(revision?: string) {
	if (busy) return;
	busy = true;
	if (!revision) confirming = null;
	failure = null;
	try {
		if (revision) await client.clearHookState(revision);
		revision = undefined;
		items = await client.hookSettings();
	} catch {
		failure = revision ? "clear" : "read";
	} finally {
		confirming = null;
		busy = false;
	}
}
</script>

<details class="group mt-3 border-t border-border-subtle pt-1 text-xs text-text-secondary" ontoggle={(event) => { if (event.currentTarget.open) void refresh(); }}>
	<summary class="flex min-h-10 cursor-pointer list-none items-center gap-1 font-medium marker:hidden">
		<ChevronDown aria-hidden="true" class="size-3 -rotate-90 transition-transform group-open:rotate-0" />{m.hook_settings({}, { locale })}
	</summary>
	{#if failure}
		<p role="alert">{failure === "clear" ? m.hook_state_clear_error({}, { locale }) : m.hook_state_error({}, { locale })}</p>
		<button class="min-h-10 hover:text-text-primary" type="button" onclick={() => void refresh()}>{m.common_retry({}, { locale })}</button>
	{:else if busy && !items.length}
		<p role="status">{m.common_loading({}, { locale })}</p>
	{:else if !items.length}
		<p>{m.hook_settings_empty({}, { locale })}</p>
	{:else}
		{#each items as item (item.path ?? item.revision)}
			{@const revision = item.revision}
			<div class="mb-3 [overflow-wrap:anywhere]">
				<p class="font-medium text-text-primary">{item.path ?? `${m.hook_state_opaque({}, { locale })} · ${item.scope} ${revision?.slice(0, 6)}`}</p>
				{#if item.settings}
					{#each Object.entries(item.settings.preferences) as [key, value] (key)}
						<div class="mt-1 flex justify-between gap-2">
							<code>{key}: {JSON.stringify(value)}</code>
							<span class="text-text-tertiary">{item.settings.preferenceSources[key]}</span>
						</div>
					{/each}
					{#if item.settings.state}
						<p class="mt-2">{m.hook_state_label({}, { locale })}</p>
						<code>{JSON.stringify(item.settings.state)}</code>
					{/if}
				{/if}
				{#if revision && confirming === revision}
					<p class="mt-2">{m.hook_state_reset({}, { locale })}</p>
					<div class="mt-2 flex justify-end gap-2">
						<button type="button" disabled={busy} class="secondary-key min-h-10 px-3" onclick={() => confirming = null}>{m.common_cancel({}, { locale })}</button>
						<button type="button" disabled={busy} class="danger-key min-h-10 px-3" onclick={() => void refresh(revision)}>{busy ? m.common_loading({}, { locale }) : m.common_reset({}, { locale })}</button>
					</div>
				{:else if revision}
					<button type="button" disabled={busy} class="block min-h-10 hover:text-text-primary disabled:opacity-50" onclick={() => confirming = revision}>{m.common_reset({}, { locale })}</button>
				{/if}
			</div>
		{/each}
	{/if}
</details>
