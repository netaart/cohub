<script lang="ts">
import { HttpError, MACHINE_COMMAND_MAX_LENGTH } from "@neta-art/cohub";
import { tick } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import {
	getComposerKeyAction,
	isMobileComposerInput,
} from "#lib/composer-keyboard.ts";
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
let field = $state<HTMLTextAreaElement>();
let busy = $state(false);
let failure = $state<"unavailable" | "unknown" | null>(null);
const command = $derived(draft.trim());
const tooLong = $derived(command.length > MACHINE_COMMAND_MAX_LENGTH);
const label = $derived(
	m.machines_run_command({ name: machine.name }, { locale }),
);
const disabled = $derived(!machine.online || busy || !command || tooLong);

/** Puts a command in the field to edit or run. */
export function fill(next: string) {
	draft = next;
	failure = null;
	void tick().then(() => {
		field?.focus();
		field?.setSelectionRange(next.length, next.length);
	});
}

function onkeydown(event: KeyboardEvent) {
	const action = getComposerKeyAction(event, {
		mobile: isMobileComposerInput(),
	});
	if (action !== "submit") return;
	event.preventDefault();
	field?.form?.requestSubmit();
}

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

<form method="post" aria-label={label} class="flex items-end gap-1 rounded-[6px] border border-border-subtle bg-bg-input p-1 transition-colors focus-within:border-brand/50 {machine.online ? '' : 'opacity-50'}" onsubmit={submit}>
	<span class="self-start py-2.5 pl-1.5 font-mono text-[16px] leading-5 text-text-tertiary select-none sm:py-1.5 sm:text-[13px] sm:leading-[18px]" aria-hidden="true">$</span>
	<textarea
		name="command"
		rows="1"
		bind:this={field}
		bind:value={draft}
		aria-label={label}
		aria-invalid={tooLong}
		placeholder={m.machines_run_placeholder({}, { locale })}
		readonly={busy}
		disabled={!machine.online}
		{onkeydown}
		oninput={() => (failure = null)}
		autocomplete="off"
		autocapitalize="none"
		autocorrect="off"
		spellcheck="false"
		class="field-sizing-content max-h-48 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-1 py-2.5 font-mono text-[16px] leading-5 text-text-primary outline-none placeholder:text-text-placeholder sm:min-h-[30px] sm:py-1.5 sm:text-[13px] sm:leading-[18px]"
	></textarea>
	<button type="submit" class="{command ? 'primary-key' : 'secondary-key'} h-10 shrink-0 px-3 text-[12px] sm:h-[30px]" {disabled}>
		{#if busy}<Spinner class="text-[12px]" />{/if}{m.machines_run_submit({}, { locale })}
	</button>
</form>
{#if tooLong || failure}
	<p class="mt-2 text-[12px] leading-5 text-error-soft" role="alert">
		{#if tooLong}
			{m.machines_run_too_long({ limit: MACHINE_COMMAND_MAX_LENGTH }, { locale })}
		{:else if failure === "unavailable"}
			{m.machines_run_unavailable({}, { locale })}
		{:else}
			{m.machines_run_failed({}, { locale })}
		{/if}
	</p>
{/if}
