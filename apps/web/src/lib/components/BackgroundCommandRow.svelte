<script lang="ts">
import type { TaskRunRecord } from "@neta-art/cohub";
import { useBackgroundCommands } from "#lib/background-commands-context.svelte.ts";
import BackgroundCommandStop from "#lib/components/BackgroundCommandStop.svelte";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	backgroundCommandStatus,
	runCommandPayload,
} from "#lib/resource-kit/task-run.ts";

const { run }: { run: TaskRunRecord } = $props();
const commands = useBackgroundCommands();
const locale = $derived(getLocale());
const status = $derived(
	backgroundCommandStatus(
		run,
		{
			stopping: commands?.stopping(run.id) ?? false,
			stopError: commands?.stopError(run.id) ?? "",
		},
		locale,
	),
);
const command = $derived(runCommandPayload(run).command);
</script>

<div class="flex min-h-7 items-center gap-2">
	<StatusGlyph tone={status.tone} motion="active" class="[--status-glyph-size:6px]" />
	<span class="min-w-0 flex-1 truncate font-mono text-[13px] text-text-placeholder" title={command}>$ {command}</span>
	<span class={`shrink-0 text-[11px] tabular-nums ${status.tone === 'error' ? 'text-status-error' : 'text-brand/75'}`}>{status.label}</span>
	<BackgroundCommandStop {run} />
</div>
{#if status.detail}
	<p class="pl-4 text-[12px] leading-snug text-status-error">{status.detail}</p>
{/if}
