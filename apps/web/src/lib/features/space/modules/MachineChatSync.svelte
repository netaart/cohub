<script lang="ts">
import type { ChatSync } from "@cohub/protocol/runtime";
import { onDestroy } from "svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	sync,
	canImport,
	request,
}: {
	sync: ChatSync;
	canImport: boolean;
	request: () => Promise<{ accepted: boolean }>;
} = $props();
const locale = $derived(getLocale());
const busy = $derived(sync.state === "scanning" || sync.state === "importing");
let pending = $state(false);
let failed = $state(false);
let reset: ReturnType<typeof setTimeout> | undefined;
onDestroy(() => clearTimeout(reset));

async function importChats() {
	pending = true;
	failed = false;
	try {
		const { accepted } = await request();
		failed = !accepted;
	} catch {
		failed = true;
	} finally {
		if (failed) pending = false;
		else
			reset = setTimeout(() => {
				pending = false;
			}, 3000);
	}
}
</script>

<div class="flex flex-col items-end gap-1 tabular-nums">
	{#if sync.state === "scanning"}
		{m.runtime_chats_scanning({}, { locale })}
	{:else if sync.state === "importing"}
		{m.runtime_chats_importing({ done: sync.done, files: sync.files }, { locale })}
	{:else if sync.state === "unavailable"}
		{m.runtime_watcher_unavailable({}, { locale })}
	{:else if sync.state === "degraded"}
		{m.runtime_chats_degraded({}, { locale })}
	{:else}
		{m.runtime_chats_watching({}, { locale })}
	{/if}
	{#if canImport && sync.harnesses.length}
		<button type="button" class="secondary-key min-h-8 px-2 text-[12px] touch:min-h-10" disabled={busy || pending} onclick={importChats}>
			{pending && !busy ? m.runtime_chats_requested({}, { locale }) : m.runtime_chats_import({}, { locale })}
		</button>
		{#if failed}<span role="alert" class="text-error-soft">{m.runtime_chats_error({}, { locale })}</span>{/if}
	{/if}
</div>
