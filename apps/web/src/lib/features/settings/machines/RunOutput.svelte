<script lang="ts">
import { MACHINE_RUN_STATE_HEADER } from "@neta-art/cohub";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const { taskRunId, locale }: { taskRunId: string; locale: Locale } = $props();

/** The output kept on screen; the machine keeps all of it. */
const KEPT = 200_000;

let text = $state("");
let loading = $state(true);
let failure = $state<string | null>(null);
let view = $state<HTMLPreElement | null>(null);
let pinned = true;

/** A finished run keeps its output's tail in its Task Run, for when the machine can't be reached. */
async function showKeptTail() {
	const { run } = await sdk.tasks.get(taskRunId);
	const output = (run.result as { output?: unknown } | null)?.output;
	if (run.status !== "completed" || typeof output !== "string") return false;
	text = output.slice(-KEPT);
	return true;
}

async function follow(signal: AbortSignal) {
	const decoder = new TextDecoder();
	let offset = 0;
	for (;;) {
		const link = await sdk.machines.output(taskRunId);
		const url = new URL(link.url);
		url.searchParams.set("offset", String(offset));
		const response = await fetch(url, {
			headers: { authorization: `Bearer ${link.token}` },
			signal,
		});
		if (!response.ok || !response.body) {
			await response.body?.cancel();
			if (!offset && (await showKeptTail())) return;
			failure =
				response.status === 503
					? m.machines_run_output_offline({}, { locale })
					: m.machines_run_output_failed({}, { locale });
			return;
		}
		// A quiet stream ends before proxies drop it; a running command is read on from where it stopped.
		const ended = response.headers.get(MACHINE_RUN_STATE_HEADER) === "ended";
		loading = false;
		const reader = response.body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			offset += value.byteLength;
			text = (text + decoder.decode(value, { stream: true })).slice(-KEPT);
		}
		if (ended) return;
	}
}

$effect(() => {
	const controller = new AbortController();
	follow(controller.signal)
		.catch(() => {
			if (!controller.signal.aborted)
				failure = m.machines_run_output_failed({}, { locale });
		})
		.finally(() => {
			loading = false;
		});
	return () => controller.abort();
});

$effect(() => {
	void text;
	if (view && pinned) view.scrollTop = view.scrollHeight;
});

function onscroll() {
	if (view)
		pinned = view.scrollHeight - view.scrollTop - view.clientHeight < 24;
}
</script>

{#if failure}
	<p class="mt-1.5 text-[11px] leading-4 text-error-soft">{failure}</p>
{:else if loading}
	<div class="mt-1.5 flex h-8 items-center text-text-tertiary"><Spinner class="text-[12px]" /></div>
{:else}
	<pre
		bind:this={view}
		{onscroll}
		class="mt-1.5 max-h-64 overflow-auto rounded-[5px] border border-border-subtle bg-bg-surface p-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap break-words text-text-secondary"
	>{text || m.machines_run_output_empty({}, { locale })}</pre>
{/if}
