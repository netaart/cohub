<script lang="ts">
import type { SharedMachine } from "@neta-art/cohub";
import { Trash2 } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { machineUserLabel } from "./format.ts";
import MachineRuns from "./MachineRuns.svelte";
import MachineSpaces from "./MachineSpaces.svelte";
import MachineTransfer from "./MachineTransfer.svelte";
import ServeFolder from "./ServeFolder.svelte";

const { machine, locale }: { machine: SharedMachine; locale: Locale } =
	$props();

let picking = $state(false);
let leaving = $state(false);

async function leave() {
	if (!confirm(m.machines_leave_confirm({ name: machine.name }, { locale })))
		return;
	leaving = true;
	try {
		const result = await sdk.machines.leave(machine.name);
		account.machines.update(() => result);
	} catch (caught) {
		alert(
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_leave_failed({}, { locale }),
		);
	} finally {
		leaving = false;
	}
}
</script>

<li class="py-4">
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<span class="truncate font-mono text-[13px] font-medium text-text-primary">{machine.name}</span>
				{#if machine.online}
					<span class="tag" data-tone="success">{m.machines_online({}, { locale })}</span>
				{:else}
					<span class="tag">{m.machines_offline({}, { locale })}</span>
				{/if}
			</div>
			<p class="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-text-tertiary">
				<UserAvatar name={machine.owner.displayName} avatarUrl={machine.owner.avatarUrl} seed={machine.owner.id} size="xxs" />
				<span class="truncate">{m.machines_shared_by({ user: machineUserLabel(machine.owner) }, { locale })} · {machine.os}/{machine.arch}</span>
			</p>
		</div>
		<button
			type="button"
			class="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
			disabled={leaving}
			aria-label={m.machines_leave({ name: machine.name }, { locale })}
			title={m.machines_leave({ name: machine.name }, { locale })}
			onclick={() => void leave()}
		>
			{#if leaving}<Spinner class="text-[14px]" />{:else}<Trash2 class="h-4 w-4" />{/if}
		</button>
	</div>

	{#if machine.spaces.length > 0}
		<MachineSpaces {machine} {locale} />
	{/if}

	{#if machine.online}
		<div class="mt-3 flex flex-wrap items-center gap-1.5">
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-expanded={picking} onclick={() => (picking = !picking)}>{m.machines_serve_folder({}, { locale })}</button>
			<MachineTransfer {machine} {locale} />
		</div>
		{#if picking}
			<ServeFolder {machine} {locale} onclose={() => (picking = false)} />
		{/if}
	{/if}

	<MachineRuns {machine} {locale} />
</li>
