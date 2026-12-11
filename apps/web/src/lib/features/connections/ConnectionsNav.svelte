<script lang="ts">
import { onMount } from "svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { page } from "$app/state";
import ConnectionsList from "./ConnectionsList.svelte";
import { watchConnections } from "./connections-sync.ts";

const locale = $derived(getLocale());
const data = $derived(account.connections.data);

onMount(() => watchConnections());
</script>

<ConnectionsList
	connections={data?.connections ?? []}
	connectors={data?.connectors ?? []}
	selectedId={page.url.searchParams.get("connection")}
	loading={account.connections.loading}
	{locale}
	variant="sidebar"
/>
