<script lang="ts">
import type { Connector } from "@neta-art/cohub";
import { CircleAlert, ExternalLink } from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { accessFor, accessSummary } from "./capabilities.ts";
import { feishuConsole } from "./connector-guide.ts";

const {
	connector,
	scopes,
	settings,
	locale,
}: {
	connector: Connector;
	scopes: string[];
	settings: Record<string, string | undefined>;
	locale: Locale;
} = $props();

const named = $derived(
	accessSummary(
		connector.capabilities,
		accessFor(connector.capabilities, scopes),
		locale,
	) || scopes.join(", "),
);
const grant = $derived(
	feishuConsole(settings).grant(
		scopes,
		connector.connect === "oauth" ? "user" : "tenant",
	),
);
</script>

<p class="flex items-start gap-2 text-[12px] leading-5 text-error-soft" role="alert">
	<CircleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
	<span class="min-w-0 break-words">
		{m.connections_scopes_not_enabled({ access: named }, { locale })}
		{#if grant}
			<a href={grant} target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_setup_grant({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
		{/if}
	</span>
</p>
