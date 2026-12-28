<script lang="ts">
import {
	type Connection,
	type Connector,
	capabilityAccess,
	capabilityScopes,
	scopesForAccess,
} from "@neta-art/cohub";
import { untrack } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { AppScopes } from "./app-scopes.svelte.ts";
import CapabilityList from "./CapabilityList.svelte";
import {
	capabilityName,
	everything,
	heldAccess,
	isWhole,
} from "./capabilities.ts";
import EnableInApp from "./EnableInApp.svelte";
import GitHubRepositoryAccess from "./GitHubRepositoryAccess.svelte";

const {
	connection,
	connector,
	connectors,
	pending,
	notEnabled,
	locale,
	onGrant,
	onEdit,
	onRecheck,
}: {
	connection: Connection;
	connector: Connector;
	connectors: readonly Connector[];
	pending: boolean;
	notEnabled: string[] | null;
	locale: Locale;
	onGrant: (scopes: string[]) => void;
	onEdit: () => void;
	onRecheck: () => void;
} = $props();

const oauth = $derived(connector.connect === "oauth");
const capabilities = $derived(connector.capabilities);
const grouped = $derived(capabilities.length > 0);
let access = $derived(heldAccess(capabilities, connection.scopes));

const missing = $derived(
	connector.scopes.supported.filter(
		(scope) => !connection.scopes.includes(scope),
	),
);
let wanted = $derived(
	missing.filter((scope) => connector.scopes.default.includes(scope)),
);

const requested = $derived(
	grouped
		? scopesForAccess(capabilities, access).filter(
				(scope) => !connection.scopes.includes(scope),
			)
		: wanted,
);
const app = new AppScopes(() => connection.id);
$effect(() => {
	if (notEnabled) untrack(() => void app.refresh());
});
const blocked = $derived(
	app.scopes
		? requested.filter((scope) => !app.scopes?.includes(scope))
		: (notEnabled ?? []),
);

const turnedOn = $derived(
	app.scopes ?? (connection.scopes.length > 0 ? connection.scopes : null),
);
const turnedOff = $derived(
	[
		...new Set(
			capabilities.flatMap((capability) =>
				capabilityScopes(capability, "write"),
			),
		),
	].filter(
		(scope) => !/^(approval|mail):/.test(scope) && !turnedOn?.includes(scope),
	),
);

function toggle(scope: string, on: boolean) {
	wanted = on ? [...wanted, scope] : wanted.filter((item) => item !== scope);
}
</script>

{#snippet scopeList(scopes: readonly string[])}
	<ul class="flex flex-wrap gap-1.5" aria-label={m.connections_scopes_granted({}, { locale })}>
		{#each scopes as scope (scope)}
			<li class="min-w-0 break-all rounded-[4px] bg-bg-hover px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">{scope}</li>
		{/each}
	</ul>
{/snippet}

<div class="flex flex-col gap-3">
	{#if oauth && grouped}
		<div class="flex flex-col">
			{#if connector.id !== "google"}
				<div class="flex justify-end">
					<button type="button" class="h-8 rounded-[5px] px-2 text-[12px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary disabled:opacity-50" disabled={pending} onclick={() => (access = everything(capabilities))}>
						{m.connections_access_everything({}, { locale })}
					</button>
				</div>
			{/if}
			<CapabilityList {capabilities} {access} granted={connection.scopes} {locale} disabled={pending} onchange={(id, level) => (access = { ...access, [id]: level })} />
		</div>
		{#snippet scopeDetails()}
			{#if connection.scopes.length > 0}
				<details class="group min-w-0 flex-1 pt-1.5">
					<summary class="cursor-pointer text-right text-[12px] text-text-tertiary hover:text-text-secondary">{m.connections_access_scopes({ count: connection.scopes.length }, { locale })}</summary>
					<div class="mt-2">{@render scopeList(connection.scopes)}</div>
				</details>
			{/if}
		{/snippet}
		{#if blocked.length > 0}
			<EnableInApp {connection} {connectors} {capabilities} scopes={blocked} {pending} checking={app.checking} {locale} onReturn={() => void app.refresh()} actions={scopeDetails} />
		{:else}
			<div class="flex flex-wrap items-start gap-3">
				<button type="button" class="{requested.length > 0 ? 'primary-key' : 'secondary-key'} h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={() => onGrant(requested)}>
					{#if pending}<Spinner class="text-[12px]" />{/if}
					{requested.length > 0 ? m.connections_grant_more({}, { locale }) : m.connections_reauthorize({}, { locale })}
				</button>
				{@render scopeDetails()}
			</div>
		{/if}
	{:else if oauth}
		{#if connection.connector === "github"}
			<p class="text-[12px] leading-5 text-text-secondary">{m.connections_github_identity({ login: connection.settings.login ?? connection.label }, { locale })}</p>
			<GitHubRepositoryAccess id={connection.id} {locale} />
		{/if}
		{#if connection.scopes.length > 0}{@render scopeList(connection.scopes)}{/if}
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
		{/if}
		<div>
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={() => onGrant(wanted)}>
				{#if pending}<Spinner class="text-[12px]" />{/if}
				{missing.length > 0 && wanted.length > 0 ? m.connections_grant_more({}, { locale }) : m.connections_reauthorize({}, { locale })}
			</button>
		</div>
	{:else}
		{#snippet credentialActions()}
			{#if connector.fields.length > 0}
				<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onEdit}>
					{m.connections_edit_credentials({}, { locale })}
				</button>
			{/if}
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onRecheck}>
				{#if pending}<Spinner class="text-[12px]" />{/if}
				{connector.connect === "qr" ? m.connections_qr_rescan({}, { locale }) : m.connections_recheck({}, { locale })}
			</button>
		{/snippet}
		{#if grouped}
			<ul class="flex flex-col">
				{#each capabilities as capability (capability.id)}
					{@const level = turnedOn ? capabilityAccess(capability, turnedOn) : null}
					{@const whole = turnedOn !== null && isWhole(capability, turnedOn)}
					<li class="flex min-h-10 items-center justify-between gap-3 border-b border-border-subtle py-1 text-[13px] last:border-b-0">
						<span class="min-w-0 truncate text-text-primary">{capabilityName(capability.id, locale)}</span>
						{#if turnedOn}
							<span class="shrink-0 text-[12px] {whole ? 'text-success-soft' : 'text-text-tertiary'}">
								{whole ? m.connections_access_on({}, { locale }) : level ? m.connections_access_partly({}, { locale }) : m.connections_access_not_on({}, { locale })}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if grouped && turnedOff.length > 0}
			<EnableInApp {connection} {connectors} {capabilities} scopes={turnedOff} {pending} checking={app.checking} {locale} onReturn={() => void app.refresh()} actions={credentialActions} />
		{:else}
			<p class="text-[12px] leading-[18px] text-text-tertiary">
				{connector.connect === "qr" ? m.connections_access_qr({}, { locale }) : m.connections_access_console({}, { locale })}
			</p>
			<div class="flex flex-wrap gap-2">{@render credentialActions()}</div>
		{/if}
	{/if}
</div>
