<script lang="ts">
import { type Connector, feishuScopeImport } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import CopyButton from "./CopyButton.svelte";

const {
	connectors,
	locale,
	requested = [],
}: {
	connectors: readonly Connector[];
	locale: Locale;
	requested?: string[];
} = $props();

const bundle = $derived(feishuScopeImport(connectors, requested));
const scopes = $derived([
	...new Set([...bundle.scopes.user, ...bundle.scopes.tenant]),
]);
</script>

<div class="flex items-start gap-1 rounded-[5px] border border-border-subtle bg-bg-input pl-2.5">
	<details class="min-w-0 flex-1">
		<summary class="flex h-8 cursor-pointer items-center text-[12px] text-text-primary">{m.connections_setup_import_count({ count: scopes.length }, { locale })}</summary>
		<ul class="flex flex-wrap gap-x-2 gap-y-0.5 pb-2 font-mono text-[11px] text-text-secondary">
			{#each scopes as scope (scope)}<li class="break-all">{scope}</li>{/each}
		</ul>
	</details>
	<CopyButton label={m.connections_copy_import({}, { locale })} text={JSON.stringify(bundle, null, 2)} {locale} />
</div>
