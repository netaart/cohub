<script lang="ts">
import { MACHINE_NAME_PATTERN, type Machine } from "@neta-art/cohub";
import { Pencil, Trash2, Users } from "lucide-svelte";
import { tick } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { MENU_SEPARATOR } from "#lib/context-menu/menu.ts";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { machinePlatform, machinePresence } from "./format.ts";
import MachineHeader from "./MachineHeader.svelte";
import MachineScreen from "./MachineScreen.svelte";
import MachineShare from "./MachineShare.svelte";
import MachineTabs from "./MachineTabs.svelte";
import MachineTransfer from "./MachineTransfer.svelte";

const {
	machine,
	locale,
	onRemoved,
}: { machine: Machine; locale: Locale; onRemoved: () => void } = $props();

const id = $props.id();

let renaming = $state(false);
let sharing = $state(false);
let draft = $state("");
let field = $state<HTMLInputElement>();
let busy = $state<"rename" | "remove" | null>(null);
let error = $state<string | null>(null);

const draftValid = $derived(MACHINE_NAME_PATTERN.test(draft));
const summary = $derived(
	[
		machine.hostname !== machine.name && machine.hostname,
		machinePlatform(machine),
	]
		.filter(Boolean)
		.join(" · "),
);

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

function startRename() {
	draft = machine.name;
	error = null;
	renaming = true;
	// After the menu has given focus back.
	void tick().then(() => field?.select());
}

async function rename(event: SubmitEvent) {
	event.preventDefault();
	if (draft === machine.name) {
		renaming = false;
		return;
	}
	if (!draftValid) return;
	busy = "rename";
	error = null;
	try {
		const result = await sdk.machines.rename(machine.name, draft);
		account.machines.update(() => result);
		renaming = false;
	} catch (caught) {
		error = failure(caught, m.machines_rename_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function remove() {
	if (!confirm(m.machines_remove_confirm({ name: machine.name }, { locale })))
		return;
	busy = "remove";
	try {
		const result = await sdk.machines.remove(machine.name);
		account.machines.update(() => result);
		onRemoved();
	} catch (caught) {
		alert(failure(caught, m.machines_remove_failed({}, { locale })));
	} finally {
		busy = null;
	}
}
</script>

<article class="space-y-5">
	{#if renaming}
	<form method="post" class="max-w-lg" onsubmit={rename}>
		<div class="flex items-center gap-2">
			<input bind:value={draft} bind:this={field} aria-label={m.machines_name({}, { locale })} aria-invalid={!draftValid} aria-describedby="{id}-hint" maxlength="63" autocomplete="off" autocapitalize="none" spellcheck="false" class="h-10 flex-1 min-w-0 rounded-[6px] border bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px] {draftValid ? 'border-border-subtle' : 'border-error-soft/50'}" onkeydown={(event) => { if (event.key === "Escape") renaming = false; }} />
			<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={!draftValid || busy === "rename"}>
				{#if busy === "rename"}<Spinner class="text-[12px]" />{/if}{m.common_save({}, { locale })}
			</button>
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => (renaming = false)}>{m.common_cancel({}, { locale })}</button>
		</div>
		<p id="{id}-hint" class="mt-1.5 text-[12px] leading-5 {draftValid ? 'text-text-tertiary' : 'text-error-soft'}">{m.machines_name_hint({}, { locale })}</p>
		{#if error}<p role="alert" class="text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
	</form>
	{:else}
		<MachineHeader
			{machine}
			{locale}
			details={summary}
			note={machinePresence(machine, locale)}
			busy={busy === "remove"}
			menu={[
				{
					id: "share",
					label: machine.grants.length > 0 ? m.machines_shared_count({ count: machine.grants.length }, { locale }) : m.machines_share({}, { locale }),
					icon: Users,
					run: () => (sharing = true),
				},
				{ id: "rename", label: m.common_rename({}, { locale }), icon: Pencil, run: startRename },
				MENU_SEPARATOR,
				{ id: "remove", label: m.machines_remove({ name: machine.name }, { locale }), icon: Trash2, danger: true, run: () => void remove() },
			]}
		>
			{#snippet actions()}
				<MachineTransfer {machine} {locale} owned disabled={!machine.online} />
			{/snippet}
		</MachineHeader>
	{/if}
	{#if machine.online}<MachineScreen {machine} {locale} />{/if}
	<div><MachineTabs {machine} {locale} owned /></div>
</article>

<MachineShare {machine} {locale} open={sharing} onclose={() => (sharing = false)} />
