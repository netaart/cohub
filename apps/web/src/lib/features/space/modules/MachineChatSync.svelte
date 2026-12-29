<script lang="ts">
import type { ChatSync } from "@cohub/protocol/runtime";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	sync,
	request,
}: {
	sync: ChatSync;
	request?: () => Promise<{ accepted: boolean }>;
} = $props();
const locale = $derived(getLocale());
const busy = $derived(sync.state === "scanning" || sync.state === "importing");
let feedback = $state<"pending" | "requested" | "failed">();

async function importChats() {
	feedback = "pending";
	const result = await request?.().catch(() => null);
	feedback = result?.accepted ? "requested" : "failed";
}

$effect(() => {
	if (feedback !== "requested") return;
	const timer = setTimeout(() => {
		feedback = undefined;
	}, 3000);
	return () => clearTimeout(timer);
});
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
	{#if request && sync.harnesses.length}
		<button type="button" class="secondary-key min-h-8 px-2 text-[12px] touch:min-h-10" disabled={busy || feedback === "pending" || feedback === "requested"} onclick={importChats}>
			{feedback === "requested" && !busy ? m.runtime_chats_requested({}, { locale }) : m.runtime_chats_import({}, { locale })}
		</button>
		{#if feedback === "failed"}<span role="alert" class="text-error-soft">{m.runtime_chats_error({}, { locale })}</span>{/if}
	{/if}
</div>
