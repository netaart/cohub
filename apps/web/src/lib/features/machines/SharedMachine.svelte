<script lang="ts">
import type { SharedMachine } from "@neta-art/cohub";
import { Trash2 } from "lucide-svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import {
	machinePlatform,
	machinePresence,
	machineUserLabel,
} from "./format.ts";
import MachineHeader from "./MachineHeader.svelte";
import MachineTabs from "./MachineTabs.svelte";
import MachineTransfer from "./MachineTransfer.svelte";

const {
	machine,
	locale,
	onRemoved,
}: {
	machine: SharedMachine;
	locale: Locale;
	onRemoved: () => void;
} = $props();

let leaving = $state(false);

async function leave() {
	if (!confirm(m.machines_leave_confirm({ name: machine.name }, { locale })))
		return;
	leaving = true;
	try {
		const result = await sdk.machines.leave(machine.name);
		account.machines.update(() => result);
		onRemoved();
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

<article class="space-y-5">
	<MachineHeader
		{machine}
		{locale}
		details={[m.machines_shared_by({ user: machineUserLabel(machine.owner) }, { locale }), machinePlatform(machine)].join(" · ")}
		note={machinePresence(machine, locale)}
		busy={leaving}
		menu={[{ id: "leave", label: m.machines_leave({ name: machine.name }, { locale }), icon: Trash2, danger: true, run: () => void leave() }]}
	>
		{#snippet actions()}
			<MachineTransfer {machine} {locale} disabled={!machine.online} />
		{/snippet}
	</MachineHeader>
	<div><MachineTabs {machine} {locale} /></div>
</article>
