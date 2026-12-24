<script lang="ts">
import { HttpError, MACHINE_COMMAND_MAX_LENGTH } from "@neta-art/cohub";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const {
	machine,
	locale,
	onstarted,
}: {
	machine: { id: string; name: string; online: boolean };
	locale: Locale;
	onstarted: (id: string, command: string) => void;
} = $props();

let draft = $state("");
let busy = $state(false);
let failure = $state<"unavailable" | "unknown" | null>(null);
const command = $derived(draft.trim());
const tooLong = $derived(command.length > MACHINE_COMMAND_MAX_LENGTH);
const label = $derived(
	m.machines_run_command({ name: machine.name }, { locale }),
);
const disabled = $derived(!machine.online || busy || !command || tooLong);

async function submit(event: SubmitEvent) {
	event.preventDefault();
	if (disabled) return;
	busy = true;
	failure = null;
	try {
		const { taskRunId } = await sdk.machines.run(machine, command);
		onstarted(taskRunId, command);
		draft = "";
	} catch (error) {
		if (error instanceof HttpError && [403, 404, 409].includes(error.status)) {
			failure = "unavailable";
			void account.machines.load({ force: true });
		} else {
			failure = "unknown";
		}
	} finally {
		busy = false;
	}
}
</script>

<form method="post" aria-label={label} class="mt-1.5 flex items-start gap-2" onsubmit={submit}>
	<textarea
		name="command"
		rows="1"
		bind:value={draft}
		aria-label={label}
		aria-invalid={tooLong}
		placeholder={label}
		readonly={busy}
		disabled={!machine.online}
		oninput={() => (failure = null)}
		autocomplete="off"
		autocapitalize="none"
		autocorrect="off"
		spellcheck="false"
		class="field-sizing-content max-h-48 min-h-11 min-w-0 flex-1 resize-y rounded-[5px] border border-border-subtle bg-bg-input px-2.5 py-2.5 font-mono text-[16px] leading-5 text-text-primary transition-colors outline-none placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:min-h-8 sm:py-1.5 sm:text-[13px] sm:leading-[18px]"
	></textarea>
	<button type="submit" class="secondary-key h-11 shrink-0 px-3 text-[12px] sm:h-8" {disabled}>
		{#if busy}<Spinner class="text-[12px]" />{/if}{m.machines_run_submit({}, { locale })}
	</button>
</form>
{#if tooLong || failure}
	<p class="mt-1 text-[12px] leading-5 text-error-soft" role="alert">
		{#if tooLong}
			{m.machines_run_too_long({ limit: MACHINE_COMMAND_MAX_LENGTH }, { locale })}
		{:else if failure === "unavailable"}
			{m.machines_run_unavailable({}, { locale })}
		{:else}
			{m.machines_run_failed({}, { locale })}
		{/if}
	</p>
{/if}
