<script lang="ts">
import type { TaskRunRecord } from "@neta-art/cohub";
import { Square } from "lucide-svelte";
import {
	isCommandRunning,
	useBackgroundCommands,
} from "#lib/background-commands-context.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

const { run }: { run: TaskRunRecord } = $props();
const commands = useBackgroundCommands();
const locale = $derived(getLocale());
const visible = $derived(
	Boolean(commands) && isCommandRunning(run) && !commands?.stopping(run.id),
);
</script>

{#if visible}
	<button
		type="button"
		class="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-text-tertiary transition-colors hover:bg-bg-hover/50 hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/35"
		onclick={() => void commands?.stop(run)}
	><Square class="h-2.5 w-2.5 fill-current" />{m.tool_command_stop({}, { locale })}</button>
{/if}
