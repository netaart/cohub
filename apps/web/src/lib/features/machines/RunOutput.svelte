<script lang="ts">
import { MACHINE_RUN_STATE_HEADER } from "@neta-art/cohub";
import { onMount } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const { taskRunId, locale }: { taskRunId: string; locale: Locale } = $props();

/** The output kept on screen; the machine keeps all of it. */
const KEPT = 200_000;
const RETRY_MAX_MS = 5_000;

let text = $state("");
let loading = $state(true);
let failure = $state<string | null>(null);
let view = $state<HTMLPreElement | null>(null);
let pinned = true;

const wait = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});

function keepOutput(output: string) {
	if (text || !output) return;
	text = output.slice(-KEPT);
	loading = false;
}

async function follow(signal: AbortSignal) {
	const decoder = new TextDecoder();
	let offset = 0;
	let failures = 0;
	let offline = false;
	for (;;) {
		if (signal.aborted) return;
		const link = await sdk.machines.output(taskRunId);
		const url = new URL(link.url);
		url.searchParams.set("offset", String(offset));
		const response = await fetch(url, {
			headers: { authorization: `Bearer ${link.token}` },
			signal,
		}).catch(() => null);
		if (response?.ok && response.body) {
			offline = false;
			// A quiet stream ends before proxies drop it; a running command is read on from where it stopped.
			const ended = response.headers.get(MACHINE_RUN_STATE_HEADER) === "ended";
			loading = false;
			failure = null;
			const reader = response.body.getReader();
			let complete = true;
			for (;;) {
				let chunk: ReadableStreamReadResult<Uint8Array>;
				try {
					chunk = await reader.read();
				} catch {
					// The stream dropped; ask again from where it stopped.
					complete = false;
					break;
				}
				if (chunk.done) break;
				offset += chunk.value.byteLength;
				failures = 0;
				text = (text + decoder.decode(chunk.value, { stream: true })).slice(
					-KEPT,
				);
			}
			if (ended && complete) return;
			continue;
		}
		await response?.body?.cancel();
		const reason = response?.headers.get(MACHINE_RUN_STATE_HEADER);
		if (response?.status === 404 && reason === "lost") {
			keepOutput(link.output);
			if (!text) failure = m.machines_run_output_lost({}, { locale });
			return;
		}
		// An ended run keeps the last of its output in its Task Run, for when the machine can't be reached.
		if (link.state === "ended") {
			keepOutput(link.output);
			if (!text) failure = m.machines_run_output_failed({}, { locale });
			else if (offset > 0)
				failure = m.machines_run_output_partial({}, { locale });
			loading = false;
			return;
		}
		// Not started yet, or its output is out of reach for now: wait and ask again.
		if (response?.status === 503 || response?.status === 404) {
			if (response.status === 503 && !offline) {
				offline = true;
				failure = m.machines_run_output_offline({}, { locale });
			}
			if (signal.aborted) return;
			failures += 1;
			await wait(
				Math.min(RETRY_MAX_MS, 500 * 2 ** Math.min(failures, 4)),
				signal,
			);
			continue;
		}
		failure =
			response?.status === 403 || response?.status === 401
				? m.machines_run_output_forbidden({}, { locale })
				: m.machines_run_output_failed({}, { locale });
		loading = false;
		return;
	}
}

// The parent keys each row by run ID. Status updates must not restart its stream at byte zero.
onMount(() => {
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

{#if failure && !text}
	<p class="mt-1.5 text-[11px] leading-4 text-error-soft">{failure}</p>
{:else if loading}
	<div class="mt-1.5 flex h-8 items-center text-text-tertiary"><Spinner class="text-[12px]" /></div>
{:else}
	<pre
		bind:this={view}
		{onscroll}
		class="mt-1.5 max-h-64 overflow-auto rounded-[5px] border border-border-subtle bg-bg-surface p-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap break-words text-text-secondary"
	>{text || m.machines_run_output_empty({}, { locale })}</pre>
	{#if failure}<p class="mt-1.5 text-[11px] leading-4 text-text-tertiary">{failure}</p>{/if}
{/if}
