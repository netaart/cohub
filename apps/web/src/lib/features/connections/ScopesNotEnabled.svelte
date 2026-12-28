<script lang="ts">
import type { Connector } from "@neta-art/cohub";
import { CircleAlert } from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { accessFor, accessSummary } from "./capabilities.ts";
import ScopeImport from "./ScopeImport.svelte";

const {
	connector,
	connectors,
	scopes,
	locale,
}: {
	connector: Connector;
	connectors: readonly Connector[];
	scopes: string[];
	locale: Locale;
} = $props();

const named = $derived(
	accessSummary(
		connector.capabilities,
		accessFor(connector.capabilities, scopes),
		locale,
	) || scopes.join(", "),
);
</script>

<div class="flex flex-col gap-1.5" role="alert">
	<p class="flex items-start gap-2 text-[12px] leading-5 text-error-soft">
		<CircleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
		<span class="min-w-0 break-words">{m.connections_scopes_not_enabled({ access: named }, { locale })}</span>
	</p>
	<ScopeImport {connectors} {locale} requested={scopes} />
</div>
