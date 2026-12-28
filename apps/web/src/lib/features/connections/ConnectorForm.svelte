<script lang="ts">
import {
	type Connection,
	type Connector,
	scopesForAccess,
} from "@neta-art/cohub";
import { ChevronDown, CircleAlert, ExternalLink } from "lucide-svelte";
import Segmented from "#lib/components/Segmented.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import CapabilityList from "./CapabilityList.svelte";
import CopyButton from "./CopyButton.svelte";
import { accessSummary, heldAccess } from "./capabilities.ts";
import { brandName, connectorName, connectorSetup } from "./connector-copy.ts";
import { feishuConsole } from "./connector-guide.ts";
import ScopeImport from "./ScopeImport.svelte";
import ScopesNotEnabled from "./ScopesNotEnabled.svelte";

const {
	id,
	connector,
	connection,
	connectors,
	redirectUri,
	locale,
	pending,
	error,
	notEnabled,
	onSubmit,
	onCancel,
}: {
	id: string;
	connector: Connector;
	connection: Connection | null;
	connectors: readonly Connector[];
	redirectUri: string;
	locale: Locale;
	pending: boolean;
	error: string;
	notEnabled: string[] | null;
	onSubmit: (fields: Record<string, string>, scopes?: string[]) => void;
	onCancel: () => void;
} = $props();

const initial = (() => {
	const values: Record<string, string> = {};
	for (const field of connector.fields) {
		values[field.key] =
			connection?.settings[field.key] ?? field.options?.[0] ?? "";
	}
	return values;
})();
let values = $state(initial);

const reusing = $derived(connection !== null);
const google = $derived(connector.id === "google");
const oauth = $derived(connector.connect === "oauth");
const brand = $derived(values.brand ?? "feishu");
const choices = $derived(connector.fields.filter((field) => field.options));
const inputs = $derived(connector.fields.filter((field) => !field.options));
const setup = $derived(connectorSetup(connector.id, locale));
const feishu = $derived(feishuConsole(values));

const capabilities = $derived(oauth ? connector.capabilities : []);
const granted = $derived(connection?.scopes ?? []);
let access = $derived(
	heldAccess(capabilities, connection ? granted : connector.scopes.default),
);
let choosing = $state(false);
const summary = $derived(
	accessSummary(
		capabilities,
		heldAccess(capabilities, scopesForAccess(capabilities, access)),
		locale,
	),
);

function fieldLabel(key: string) {
	if (key === "appId") return m.connections_field_app_id({}, { locale });
	if (key === "clientId") return m.connections_field_client_id({}, { locale });
	if (key === "clientSecret" && connector.id === "dingtalk_bot")
		return m.connections_field_client_secret({}, { locale });
	if (key === "appSecret" || key === "clientSecret")
		return m.connections_field_app_secret({}, { locale });
	if (key === "token") return m.connections_field_bot_token({}, { locale });
	if (key === "brand") return m.connections_brand_label({}, { locale });
	return key;
}

function focusFirstEmpty(form: HTMLFormElement) {
	const inputs = [...form.querySelectorAll<HTMLInputElement>("input")];
	(inputs.find((input) => !input.value) ?? inputs[0])?.focus();
}

function submit(event: SubmitEvent) {
	event.preventDefault();
	const fields: Record<string, string> = {};
	for (const [key, value] of Object.entries(values)) {
		if (value.trim()) fields[key] = value.trim();
	}
	onSubmit(
		fields,
		capabilities.length > 0 ? scopesForAccess(capabilities, access) : undefined,
	);
}
</script>

<form
	{id}
	class="space-y-4"
	aria-labelledby="{id}-title"
	onsubmit={submit}
	{@attach focusFirstEmpty}
>
	<h3 id="{id}-title" class="sr-only">
		{m.connections_form_title({ connector: connectorName(connector.id, locale, brand) }, { locale })}
	</h3>

	{#each reusing ? [] : choices as field (field.key)}
		<Segmented
			label={fieldLabel(field.key)}
			options={(field.options ?? []).map((option) => ({ value: option, label: field.key === "brand" ? brandName(option, locale) : option }))}
			value={values[field.key] ?? ""}
			onchange={(value) => (values[field.key] = value)}
		/>
	{/each}

	{#if google}
		<p class="text-[13px] leading-5 text-text-secondary">{m.connections_google_choose({}, { locale })}</p>
		<CapabilityList {capabilities} {access} {granted} {locale} disabled={pending} onchange={(id, level) => (access = { ...access, [id]: level })} />
	{:else if setup}
		<p class="text-[12px] leading-[18px] text-text-secondary">
			{setup.text}
			<a
				href={setup.href}
				target="_blank"
				rel="noopener noreferrer"
				class="inline-flex items-center gap-0.5 text-brand hover:underline"
			>{setup.link}<ExternalLink class="h-3 w-3" /></a>
		</p>
	{:else}
		<ol class="space-y-3 text-[12px] leading-[18px] text-text-secondary">
			<li class="flex gap-2">
				<span class="step">1</span>
				<div class="min-w-0">
					<p>
						{m.connections_setup_app({}, { locale })}
						<a
							href={feishu.app}
							target="_blank"
							rel="noopener noreferrer"
							class="inline-flex items-center gap-0.5 text-brand hover:underline"
						>{brandName(brand, locale)} {m.connections_setup_open_platform({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
					</p>
					<p class="mt-0.5 text-text-tertiary">{m.connections_setup_same_app({ brand: brandName(brand, locale) }, { locale })}</p>
				</div>
			</li>
			{#if oauth}
				<li class="flex gap-2">
					<span class="step">2</span>
					<div class="min-w-0 flex-1">
						<p>
							{m.connections_setup_redirect({}, { locale })}
							{#if feishu.security}
								<a href={feishu.security} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_setup_open_security({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
							{/if}
						</p>
						<div class="mt-1 flex items-center gap-1 rounded-[5px] border border-border-subtle bg-bg-input pl-2.5">
							<code class="min-w-0 flex-1 truncate font-mono text-[12px] text-text-primary" title={redirectUri}>{redirectUri}</code>
							<CopyButton label={m.connections_copy_redirect({}, { locale })} text={redirectUri} {locale} />
						</div>
					</div>
				</li>
			{/if}
			<li class="flex gap-2">
				<span class="step">{oauth ? 3 : 2}</span>
				<div class="min-w-0 flex-1">
					<p>{m.connections_setup_import({}, { locale })}</p>
					<div class="mt-1"><ScopeImport {connectors} {locale} requested={scopesForAccess(capabilities, access)} /></div>
				</div>
			</li>
			{#if !oauth}
				<li class="flex gap-2">
					<span class="step">3</span>
					<p class="min-w-0">{m.connections_setup_events({}, { locale })}</p>
				</li>
			{/if}
		</ol>
	{/if}

	<div class="grid gap-3 empty:hidden {inputs.length > 1 ? 'sm:grid-cols-2' : ''}">
		{#each inputs as field (field.key)}
			{@const inputId = `${id}-${field.key}`}
			{@const optional = field.secret && reusing}
			<div class="flex flex-col gap-1">
				<label for={inputId} class="text-[12px] font-medium text-text-secondary">{fieldLabel(field.key)}</label>
				<input
					id={inputId}
					name={field.key}
					type={field.secret ? "password" : "text"}
					class="h-10 rounded-[5px] border border-border-subtle bg-bg-input px-3 font-mono text-[16px] text-text-primary transition-colors outline-none placeholder:text-text-placeholder focus:border-brand sm:h-9 sm:text-[13px]"
					placeholder={field.placeholder}
					autocomplete="off"
					inputmode={connector.id === "qq_bot" && field.key === "appId" ? "numeric" : undefined}
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					required={!optional}
					aria-describedby={optional ? `${inputId}-hint` : undefined}
					disabled={pending || (reusing && !field.secret)}
					bind:value={values[field.key]}
				/>
				{#if optional}
					<p id="{inputId}-hint" class="text-[11px] leading-4 text-text-tertiary">{m.connections_field_secret_keep({}, { locale })}</p>
				{/if}
			</div>
		{/each}
	</div>

	{#if !google && capabilities.length > 0}
		<div class="flex flex-col gap-1">
			<div class="flex items-center justify-between gap-3">
				<span class="text-[12px] font-medium text-text-secondary">{m.connections_access_label({}, { locale })}</span>
				<button type="button" class="inline-flex h-8 items-center gap-1 rounded-[5px] px-2 text-[12px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary" aria-expanded={choosing} onclick={() => (choosing = !choosing)}>
					{m.connections_access_change({}, { locale })}<ChevronDown class="h-3.5 w-3.5 transition-transform {choosing ? 'rotate-180' : ''}" />
				</button>
			</div>
			{#if choosing}
				<CapabilityList {capabilities} {access} {granted} {locale} disabled={pending} onchange={(id, level) => (access = { ...access, [id]: level })} />
			{:else}
				<p class="text-[12px] leading-[18px] text-text-tertiary">{summary || m.connections_access_nothing({}, { locale })}</p>
			{/if}
		</div>
	{/if}

	{#if notEnabled}
		<ScopesNotEnabled {connector} {connectors} scopes={notEnabled} {locale} />
	{:else if error}
		<p class="flex items-start gap-2 text-[12px] leading-5 text-error-soft" role="alert">
			<CircleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
			<span class="min-w-0 break-words">{error}</span>
		</p>
	{/if}

	<div class="flex justify-end gap-2">
		<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onCancel}>
			{m.common_cancel({}, { locale })}
		</button>
		<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending || (google && !summary)}>
			{#if pending}<Spinner class="text-[12px]" />{/if}
			{google ? m.connections_google_continue({}, { locale }) : oauth ? m.connections_continue({}, { locale }) : m.connections_connect({}, { locale })}
		</button>
	</div>
</form>

<style>
	.step {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		border: 1px solid var(--border-subtle);
		border-radius: 9999px;
		font-size: 10px;
		color: var(--text-tertiary);
	}
</style>
