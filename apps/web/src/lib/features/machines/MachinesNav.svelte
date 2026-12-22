<script lang="ts">
import { onMount } from "svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { page } from "$app/state";
import MachinesList from "./MachinesList.svelte";
import { watchMachines } from "./machines-sync.ts";

const locale = $derived(getLocale());
const data = $derived(account.machines.data);

onMount(() => watchMachines());
</script>

<MachinesList
	machines={data?.machines ?? []}
	shared={data?.shared ?? []}
	selectedId={page.url.searchParams.get("machine")}
	loading={account.machines.loading}
	{locale}
	variant="sidebar"
/>
