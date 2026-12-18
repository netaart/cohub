<script lang="ts">
import { MACHINE_RUNS_ROOT, type MachineSpace } from "@neta-art/cohub";
import { X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { machineUserLabel } from "./format.ts";

const {
	machine,
	locale,
}: {
	/** One of the user's machines, or one shared with them, named `<owner>/<name>`. */
	machine: { name: string; spaces: MachineSpace[] };
	locale: Locale;
} = $props();

let stopping = $state<string | null>(null);

function spaceStatus(space: MachineSpace) {
	if (space.status === "serving")
		return { tone: "success", label: m.machines_space_serving({}, { locale }) };
	if (space.status === "error")
		return { tone: "warning", label: m.machines_space_error({}, { locale }) };
	return { tone: undefined, label: m.machines_space_offline({}, { locale }) };
}

async function unserve(space: MachineSpace) {
	if (!confirm(m.machines_unserve_confirm({ name: space.name }, { locale })))
		return;
	stopping = space.id;
	try {
		const result = await sdk.machines.unserve(machine.name, space.id);
		account.machines.update(() => result);
	} catch (caught) {
		alert(
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_unserve_failed({}, { locale }),
		);
	} finally {
		stopping = null;
	}
}
</script>

<ul class="mt-3 space-y-2">
	{#each machine.spaces as space (space.id)}
		{@const status = spaceStatus(space)}
		{@const theirs = space.owner.id !== authStore.userUuid}
		<li class="flex min-w-0 items-start gap-2">
			<div class="min-w-0 flex-1">
				{#if theirs}
					<p class="truncate text-[13px] text-text-primary">{space.name}</p>
				{:else}
					<a href={`/spaces/${space.id}`} class="block truncate text-[13px] text-text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50">{space.name}</a>
				{/if}
				<p class="truncate text-[11px] text-text-tertiary" title={space.root}>
					{#if space.root === MACHINE_RUNS_ROOT}{m.machines_space_runs({}, { locale })}{:else}<span class="font-mono">{space.root}</span>{/if}{#if theirs}{` · ${m.machines_space_of({ user: machineUserLabel(space.owner) }, { locale })}`}{/if}
				</p>
				{#if space.error}<p class="mt-0.5 line-clamp-2 break-words text-[11px] leading-4 text-error-soft" title={space.error}>{space.error}</p>{/if}
			</div>
			<span class="tag mt-0.5" data-tone={status.tone}>{status.label}</span>
			<button
				type="button"
				class="-my-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:-my-1 sm:h-8 sm:w-8"
				disabled={stopping === space.id}
				aria-label={m.machines_unserve({ name: space.name }, { locale })}
				title={m.machines_unserve({ name: space.name }, { locale })}
				onclick={() => void unserve(space)}
			>
				{#if stopping === space.id}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" />{/if}
			</button>
		</li>
	{/each}
</ul>
