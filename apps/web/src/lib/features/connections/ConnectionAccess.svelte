<script lang="ts">
import type { Connection, Connector } from "@neta-art/cohub";
import { ExternalLink } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { feishuConsole } from "./connector-guide.ts";

const {
	connection,
	connector,
	pending,
	locale,
	onGrant,
	onEdit,
	onRecheck,
}: {
	connection: Connection;
	connector: Connector;
	pending: boolean;
	locale: Locale;
	onGrant: (scopes: string[]) => void;
	onEdit: () => void;
	onRecheck: () => void;
} = $props();

const oauth = $derived(connector.connect === "oauth");
const missing = $derived(
	connector.scopes.supported.filter(
		(scope) => !connection.scopes.includes(scope),
	),
);
let wanted = $derived(
	missing.filter((scope) => connector.scopes.default.includes(scope)),
);

const feishu = $derived(
	connector.id === "feishu" || connector.id === "feishu_bot"
		? feishuConsole(connection.settings)
		: null,
);
const consoleGrant = $derived(
	feishu?.grant(
		oauth ? wanted : connector.scopes.default,
		oauth ? "user" : "tenant",
	) ?? null,
);

function toggle(scope: string, on: boolean) {
	wanted = on ? [...wanted, scope] : wanted.filter((item) => item !== scope);
}
</script>

<div class="flex flex-col gap-3">
	{#if oauth}
		{#if connection.scopes.length > 0}
			<ul class="flex flex-wrap gap-1.5" aria-label={m.connections_scopes_granted({}, { locale })}>
				{#each connection.scopes as scope (scope)}
					<li class="rounded-[4px] bg-bg-hover px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">{scope}</li>
				{/each}
			</ul>
		{/if}
		{#if missing.length > 0}
			<fieldset class="min-w-0" disabled={pending}>
				<legend class="text-[12px] text-text-tertiary">{m.connections_scopes_more({}, { locale })}</legend>
				<ul class="mt-1.5 flex flex-col gap-1.5">
					{#each missing as scope (scope)}
						<li>
							<label class="inline-flex items-center gap-2 font-mono text-[12px] text-text-primary">
								<input type="checkbox" checked={wanted.includes(scope)} onchange={(event) => toggle(scope, event.currentTarget.checked)} />
								{scope}
							</label>
						</li>
					{/each}
				</ul>
			</fieldset>
			{#if feishu && consoleGrant}
				<p class="text-[12px] leading-[18px] text-text-tertiary">
					{m.connections_scopes_enable_first({}, { locale })}
					<a href={consoleGrant} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_setup_grant({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
				</p>
			{/if}
		{/if}
		<div>
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={() => onGrant(wanted)}>
				{#if pending}<Spinner class="text-[12px]" />{/if}
				{missing.length > 0 && wanted.length > 0 ? m.connections_grant_more({}, { locale }) : m.connections_reauthorize({}, { locale })}
			</button>
		</div>
	{:else}
		<p class="text-[12px] leading-[18px] text-text-tertiary">
			{connector.connect === "qr" ? m.connections_access_qr({}, { locale }) : m.connections_access_console({}, { locale })}
			{#if consoleGrant}
				<a href={consoleGrant} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_manage_permissions({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
			{/if}
		</p>
		<div class="flex flex-wrap gap-2">
			{#if connector.fields.length > 0}
				<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onEdit}>
					{m.connections_edit_credentials({}, { locale })}
				</button>
			{/if}
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onRecheck}>
				{#if pending}<Spinner class="text-[12px]" />{/if}
				{connector.connect === "qr" ? m.connections_qr_rescan({}, { locale }) : m.connections_recheck({}, { locale })}
			</button>
		</div>
	{/if}
</div>
