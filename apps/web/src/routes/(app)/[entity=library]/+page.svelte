<script lang="ts">
import LibraryConnections from "#lib/features/library/LibraryConnections.svelte";
import LibraryInbox from "#lib/features/library/LibraryInbox.svelte";
import LibraryMachines from "#lib/features/library/LibraryMachines.svelte";
import LibraryPage from "#lib/features/library/LibraryPage.svelte";
import { page } from "$app/state";
</script>

{#if page.params.entity === "inbox"}
	<LibraryInbox />
{:else if page.params.entity === "connections"}
	<LibraryConnections />
{:else if page.params.entity === "machines"}
	<LibraryMachines />
{:else}
	<LibraryPage />
{/if}
