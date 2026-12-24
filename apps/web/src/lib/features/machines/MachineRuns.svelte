<script lang="ts">
import type { MachineRun } from "@neta-art/cohub";
import { ChevronRight, Copy, RotateCcw, Square } from "lucide-svelte";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import Spinner from "#lib/components/Spinner.svelte";
import { MENU_SEPARATOR } from "#lib/context-menu/menu.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { haptic } from "#lib/haptics.ts";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import CopyCommand from "./CopyCommand.svelte";
import { machineUserLabel } from "./format.ts";
import MachineCommand from "./MachineCommand.svelte";
import MachineRow from "./MachineRow.svelte";
import RunOutput from "./RunOutput.svelte";

const {
	machine,
	locale,
}: {
	machine: { id: string; name: string; online: boolean; runs: MachineRun[] };
	locale: Locale;
} = $props();

type RunRow = MachineRun | Pick<MachineRun, "id" | "command">;
let runs = $derived<RunRow[]>(machine.runs);

let composer = $state<MachineCommand>();
let open = $state<string | null>(null);
let stopping = $state<string | null>(null);

function started(id: string, command: string) {
	open = id;
	if (machine.runs.some((run) => run.id === id)) return;
	// Follow the accepted run immediately, even if machines.changed is late or missed.
	runs = [{ id, command }, ...machine.runs];
	void account.machines.load({ force: true });
}

const active = (run: RunRow) =>
	!("status" in run) || run.status === "pending" || run.status === "running";

function runStatus(run: RunRow) {
	if (!("status" in run) || run.status === "pending")
		return { tone: undefined, label: m.machines_run_pending({}, { locale }) };
	if (run.status === "running")
		return { tone: "success", label: m.machines_run_running({}, { locale }) };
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

async function stop(run: RunRow) {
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

function menu(run: RunRow) {
	return {
		title: run.command,
		items: [
			machine.online && {
				id: "reuse",
				label: m.machines_run_reuse({}, { locale }),
				icon: RotateCcw,
				run: () => composer?.fill(run.command),
			},
			{
				id: "copy",
				label: m.machines_copy_command({}, { locale }),
				icon: Copy,
				run: () => {
					copyTextToClipboard(run.command).then(
						() => haptic("confirm"),
						() => haptic("reject"),
					);
				},
			},
			MENU_SEPARATOR,
			active(run) && {
				id: "stop",
				label: m.machines_run_stop({}, { locale }),
				icon: Square,
				danger: true,
				disabled: stopping === run.id,
				run: () => void stop(run),
			},
		],
	};
}
</script>

	<MachineCommand bind:this={composer} {machine} {locale} onstarted={started} />
	{#if runs.length > 0}
		<ul class="mt-2">
			{#each runs as run (run.id)}
				{@const status = runStatus(run)}
				{@const expanded = open === run.id}
				<li>
					<MachineRow {locale} menu={() => menu(run)}>
						<button
							type="button"
							class="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left outline-none sm:min-h-10"
							aria-expanded={expanded}
							onclick={() => (open = expanded ? null : run.id)}
						>
							<ChevronRight class="h-3.5 w-3.5 shrink-0 text-text-tertiary transition-transform duration-150 ease-out motion-reduce:transition-none {expanded ? 'rotate-90' : ''}" aria-hidden="true" />
							<span class="min-w-0 flex-1 truncate font-mono text-[12px] text-text-primary" title={run.command}>{run.command}</span>
							{#if "status" in run && run.status === "exited" && run.exitCode === 0}
								<span class="sr-only">{status.label}</span>
							{:else}
								<span class="tag" data-tone={status.tone}>{status.label}</span>
							{/if}
							{#if "user" in run}
								{@const theirs = run.user.id !== authStore.userUuid}
								<span class="max-w-[45%] shrink-0 truncate text-[12px] text-text-tertiary">{theirs ? `${machineUserLabel(run.user)} · ` : ""}{formatTimeAgo(run.createdAt, locale)}</span>
							{/if}
						</button>
						{#snippet action()}
							{#if active(run)}
								<button type="button" class="tool-key is-danger [--tool-key-size:40px] sm:[--tool-key-size:32px]" disabled={stopping === run.id} aria-label={m.machines_run_stop({}, { locale })} title={m.machines_run_stop({}, { locale })} onclick={() => void stop(run)}>
									{#if stopping === run.id}<Spinner class="text-[12px]" />{:else}<Square class="h-3 w-3" fill="currentColor" aria-hidden="true" />{/if}
								</button>
							{:else}
								<button type="button" class="tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px]" disabled={!machine.online} aria-label={m.machines_run_reuse({}, { locale })} title={m.machines_run_reuse({}, { locale })} onclick={() => composer?.fill(run.command)}>
									<RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
								</button>
							{/if}
						{/snippet}
					</MachineRow>
					{#if expanded}
						<div class="pt-1 pb-3 pl-5.5">
							<CopyCommand command={run.command} {locale} wrap />
							<RunOutput taskRunId={run.id} {locale} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="mt-2 text-[12px] leading-5 text-text-tertiary">{m.machines_runs_empty({}, { locale })}</p>
	{/if}
