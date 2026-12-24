<script lang="ts">
import { ArrowLeft } from "lucide-svelte";
import { onMount } from "svelte";
import ListHeader from "#lib/components/list-page/ListHeader.svelte";
import MachinesList from "#lib/features/machines/MachinesList.svelte";
import {
	MACHINES_HREF,
	machineHref,
} from "#lib/features/machines/machine-links.ts";
import { watchMachines } from "#lib/features/machines/machines-sync.ts";
import OwnedMachine from "#lib/features/machines/OwnedMachine.svelte";
import PairMachine from "#lib/features/machines/PairMachine.svelte";
import SharedMachine from "#lib/features/machines/SharedMachine.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useCompactShell } from "#lib/layout/compact-shell.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { uiState } from "#lib/stores/ui.svelte.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import LibraryTabs from "./LibraryTabs.svelte";

const locale = $derived(getLocale());
const compact = $derived(useCompactShell());
const listInSidebar = $derived(!compact && !uiState.leftSidebarCollapsed);
const data = $derived(account.machines.data);
const machines = $derived(data?.machines ?? []);
const shared = $derived(data?.shared ?? []);
const selectedId = $derived(page.url.searchParams.get("machine"));
const owned = $derived(machines.find((machine) => machine.id === selectedId));
const joined = $derived(shared.find((machine) => machine.id === selectedId));
const selected = $derived(owned ?? joined);
const hasMachines = $derived(machines.length > 0 || shared.length > 0);
const pairing = $derived(page.url.searchParams.has("pair"));
const showList = $derived(
	!selected && !listInSidebar && hasMachines && !pairing,
);
const showBack = $derived(
	!listInSidebar && (Boolean(selected) || (pairing && hasMachines)),
);

onMount(() => watchMachines());

function navigate(href: string) {
	void goto(href, { replace: true, reset: false });
}
</script>

<svelte:head>
	<title>{selected ? `${selected.name} · ` : ""}{m.library_machines({}, { locale })} · Cohub</title>
</svelte:head>

<section class="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-bg-primary">
	{#if !listInSidebar && !showBack}
		<div class="shrink-0">
			<ListHeader title={m.nav_tab_library({}, { locale })}>
				<LibraryTabs variant="header" />
			</ListHeader>
		</div>
	{/if}

	<div class="min-h-0 flex-1 overflow-y-auto">
		{#if showList}
			<MachinesList {machines} {shared} selectedId={null} loading={false} {locale} variant="page" />
		{:else}
			<div class="mx-auto w-full px-4 pb-12 sm:px-8 {selected || account.machines.loading ? 'max-w-5xl' : 'max-w-2xl'} {showBack ? 'pt-4' : 'pt-6 sm:pt-8'}">
				{#if showBack}
					<a href={MACHINES_HREF} class="-ml-1.5 mb-3 inline-flex h-8 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-tertiary hover:bg-bg-hover hover:text-text-secondary">
						<ArrowLeft class="h-3.5 w-3.5" />{m.library_machines({}, { locale })}
					</a>
				{/if}
				{#if account.machines.loading}
					<div class="space-y-2" aria-hidden="true">
						<div class="h-14 rounded-md bg-bg-hover-strong"></div>
						<div class="h-14 rounded-md bg-bg-hover-strong"></div>
					</div>
				{:else if !data}
					<p class="text-[12px] text-error-soft" role="alert">{account.machines.errorMessage(m.machines_load_failed({}, { locale }))}</p>
				{:else}
					{#key selected?.id}
						{#if owned}
							<OwnedMachine machine={owned} {locale} onRemoved={() => navigate(MACHINES_HREF)} />
						{:else if joined}
							<SharedMachine machine={joined} {locale} onRemoved={() => navigate(MACHINES_HREF)} />
						{:else}
							<PairMachine {machines} {locale} onPaired={(machine) => navigate(machineHref(machine.id))} />
						{/if}
					{/key}
				{/if}
			</div>
		{/if}
	</div>
</section>
