<script lang="ts">
import type { MachineRun, MachineSpace } from "@neta-art/cohub";
import Segmented from "#lib/components/Segmented.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import MachinePorts from "./MachinePorts.svelte";
import MachineRuns from "./MachineRuns.svelte";
import MachineSpaces from "./MachineSpaces.svelte";
import { machinePorts } from "./machine-ports.ts";

const {
	machine,
	locale,
	owned = false,
}: {
	machine: {
		id: string;
		name: string;
		online: boolean;
		spaces: MachineSpace[];
		runs: MachineRun[];
	};
	locale: Locale;
	owned?: boolean;
} = $props();

type Tab = "spaces" | "runs" | "ports";
let picked = $state<Tab>("spaces");

const hasPorts = $derived(owned && machine.online);
const tab = $derived(picked === "ports" && !hasPorts ? "spaces" : picked);
const openPorts = $derived(
	hasPorts ? (machinePorts(machine).data?.length ?? 0) : 0,
);
const options = $derived<{ value: Tab; label: string }[]>([
	{ value: "spaces", label: m.library_spaces({}, { locale }) },
	{ value: "runs", label: m.machines_runs({}, { locale }) },
	...(hasPorts
		? [
				{
					value: "ports" as const,
					label: [m.machines_ports({}, { locale }), openPorts || ""]
						.join(" ")
						.trim(),
				},
			]
		: []),
]);
const labelOf = (value: Tab) =>
	options.find((option) => option.value === value)?.label;
</script>

<Segmented role="tablist" label={machine.name} value={tab} {options} onchange={(value) => (picked = value)} />

<!-- Every panel stays mounted: drafts and a followed output survive switching. -->
<div class="mt-4">
	<div role="tabpanel" aria-label={labelOf("spaces")} hidden={tab !== "spaces"}><MachineSpaces {machine} {locale} {owned} /></div>
	<div role="tabpanel" aria-label={labelOf("runs")} hidden={tab !== "runs"}><MachineRuns {machine} {locale} /></div>
	{#if hasPorts}
		<div role="tabpanel" aria-label={labelOf("ports")} hidden={tab !== "ports"}><MachinePorts {machine} {locale} /></div>
	{/if}
</div>
