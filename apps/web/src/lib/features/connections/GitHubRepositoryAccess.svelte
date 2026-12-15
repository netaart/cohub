<script lang="ts">
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { RepositoryAccess } from "./repository-access.svelte.ts";

const { id, locale }: { id: string; locale: Locale } = $props();
const repositories = new RepositoryAccess(() => id);
</script>

{#if repositories.access}
	{@const { selection, count, manageUrl } = repositories.access}
	<p class="text-[12px] leading-5 text-text-primary">
		{selection === "selected"
			? m.connections_github_repos_selected({ count }, { locale })
			: m.connections_github_repos_all({ count }, { locale })}
		{#if manageUrl}
			<span class="text-text-tertiary" aria-hidden="true">·</span>
			<a href={manageUrl} target="_blank" rel="noopener noreferrer" class="text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.connections_github_manage({}, { locale })}</a>
		{/if}
	</p>
{/if}
