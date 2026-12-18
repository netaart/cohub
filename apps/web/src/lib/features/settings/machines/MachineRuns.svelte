<script lang="ts">
import type { MachineRun } from "@neta-art/cohub";
import { X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { machineUserLabel } from "./format.ts";
import RunOutput from "./RunOutput.svelte";

const { runs, locale }: { runs: MachineRun[]; locale: Locale } = $props();

let open = $state<string | null>(null);
let stopping = $state<string | null>(null);

const active = (run: MachineRun) =>
	run.status === "pending" || run.status === "running";

function runStatus(run: MachineRun) {
	if (run.status === "running")
		return { tone: "success", label: m.machines_run_running({}, { locale }) };
	if (run.status === "pending")
		return { tone: undefined, label: m.machines_run_pending({}, { locale }) };
	if (run.status === "aborted")
		return { tone: undefined, label: m.machines_run_stopped({}, { locale }) };
	if (run.exitCode === 0)
		return { tone: undefined, label: m.machines_run_done({}, { locale }) };
	return {
		tone: "warning",
		label: m.machines_run_exit(
			{ code: String(run.exitCode ?? "?") },
			{ locale },
		),
	};
}

async function stop(run: MachineRun) {
	if (
		!confirm(m.machines_run_stop_confirm({ command: run.command }, { locale }))
	)
		return;
	stopping = run.id;
	try {
		await sdk.tasks.stop(run.id);
	} catch (caught) {
		alert(
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_run_stop_failed({}, { locale }),
		);
	} finally {
		stopping = null;
	}
}
</script>

<section class="mt-4">
	<h3 class="text-[12px] font-medium text-text-secondary">{m.machines_runs({}, { locale })}</h3>
	<ul class="mt-1.5 space-y-1">
		{#each runs as run (run.id)}
			{@const status = runStatus(run)}
			{@const theirs = run.user.id !== authStore.userUuid}
			<li>
				<div class="flex min-w-0 items-start gap-2">
					<button
						type="button"
						class="-mx-1.5 min-w-0 flex-1 rounded-[5px] px-1.5 py-1 text-left transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50"
						aria-expanded={open === run.id}
						onclick={() => (open = open === run.id ? null : run.id)}
					>
						<span class="block truncate font-mono text-[12px] text-text-primary" title={run.command}>{run.command}</span>
						<span class="block truncate text-[11px] text-text-tertiary">{theirs ? `${machineUserLabel(run.user)} · ` : ""}{formatTimeAgo(run.createdAt, locale)}</span>
					</button>
					<span class="tag mt-1.5" data-tone={status.tone}>{status.label}</span>
					{#if active(run)}
						<button
							type="button"
							class="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
							disabled={stopping === run.id}
							aria-label={m.machines_run_stop({}, { locale })}
							title={m.machines_run_stop({}, { locale })}
							onclick={() => void stop(run)}
						>
							{#if stopping === run.id}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" />{/if}
						</button>
					{:else}
						<span class="w-10 shrink-0 sm:w-8" aria-hidden="true"></span>
					{/if}
				</div>
				{#if open === run.id}
					<RunOutput taskRunId={run.id} {locale} />
				{/if}
			</li>
		{/each}
	</ul>
</section>
