<script lang="ts">
import type { Connection, Connector } from "@neta-art/cohub";
import { Check, CircleAlert, Copy, ExternalLink } from "lucide-svelte";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import Segmented from "#lib/components/Segmented.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { brandName, connectorName, connectorSetup } from "./connector-copy.ts";
import { feishuConsole } from "./connector-guide.ts";

const {
	id,
	connector,
	connection,
	redirectUri,
	locale,
	pending,
	error,
	onSubmit,
	onCancel,
}: {
	id: string;
	connector: Connector;
	connection: Connection | null;
	redirectUri: string;
	locale: Locale;
	pending: boolean;
	error: string;
	onSubmit: (fields: Record<string, string>) => void;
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
const oauth = $derived(connector.connect === "oauth");
const brand = $derived(values.brand ?? "feishu");
const choices = $derived(connector.fields.filter((field) => field.options));
const inputs = $derived(connector.fields.filter((field) => !field.options));
const scopes = $derived(connector.scopes.default);
const setup = $derived(connectorSetup(connector.id, locale));
const feishu = $derived(feishuConsole(values));
const grant = $derived(feishu.grant(scopes, oauth ? "user" : "tenant"));

function fieldLabel(key: string) {
	if (key === "appId") return m.connections_field_app_id({}, { locale });
	if (key === "appSecret" || key === "clientSecret")
		return m.connections_field_app_secret({}, { locale });
	if (key === "token") return m.connections_field_bot_token({}, { locale });
	if (key === "brand") return m.connections_brand_label({}, { locale });
	return key;
}

let copied = $state<{ item: string; ok: boolean } | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

async function copy(item: string, text: string) {
	clearTimeout(copyTimer);
	copied = null;
	let ok = true;
	try {
		await copyTextToClipboard(text);
	} catch {
		ok = false;
	}
	copied = { item, ok };
	copyTimer = setTimeout(() => (copied = null), 2000);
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
	onSubmit(fields);
}
</script>

{#snippet copyButton(item: string, label: string, text: string)}
	{@const state = copied?.item === item ? copied : null}
	<span class="relative inline-flex shrink-0">
		<button
			type="button"
			class="flex h-8 min-w-8 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50"
			aria-label={label}
			title={label}
			onclick={() => void copy(item, text)}
		>
			{#if state?.ok}<Check class="h-3.5 w-3.5 text-success" />{:else}<Copy class="h-3.5 w-3.5" />{/if}
		</button>
		<span
			class="pointer-events-none absolute right-0 bottom-full mb-1 rounded-[4px] bg-bg-elevated px-1.5 py-0.5 text-[11px] whitespace-nowrap text-text-secondary shadow-sm transition-opacity {state ? 'opacity-100' : 'opacity-0'}"
			role="status"
		>
			{state ? (state.ok ? m.connections_copied({}, { locale }) : m.connections_copy_failed({}, { locale })) : ""}
		</span>
	</span>
{/snippet}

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

	{#if setup}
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
							{@render copyButton("redirect", m.connections_copy_redirect({}, { locale }), redirectUri)}
						</div>
					</div>
				</li>
			{/if}
			<li class="flex gap-2">
				<span class="step">{oauth ? 3 : 2}</span>
				<div class="min-w-0 flex-1">
					<p>
						{oauth ? m.connections_setup_scopes({}, { locale }) : m.connections_setup_bot({}, { locale })}
						{#if grant}
							<a href={grant} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_setup_grant({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
						{/if}
					</p>
					<div class="mt-1 flex items-start gap-1 rounded-[5px] border border-border-subtle bg-bg-input py-1 pl-2.5">
						<ul class="flex min-w-0 flex-1 flex-wrap gap-x-2 gap-y-0.5 py-0.5 font-mono text-[11px] text-text-primary">
							{#each scopes as scope (scope)}<li class="break-all">{scope}</li>{/each}
						</ul>
						{@render copyButton("scopes", m.connections_copy_scopes({}, { locale }), scopes.join("\n"))}
					</div>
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

	<div class="grid gap-3 {inputs.length > 1 ? 'sm:grid-cols-2' : ''}">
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

	{#if error}
		<p class="flex items-start gap-2 text-[12px] leading-5 text-error-soft" role="alert">
			<CircleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" />
			<span class="min-w-0 break-words">{error}</span>
		</p>
	{/if}

	<div class="flex justify-end gap-2">
		<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={onCancel}>
			{m.common_cancel({}, { locale })}
		</button>
		<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending}>
			{#if pending}<Spinner class="text-[12px]" />{/if}
			{oauth ? m.connections_continue({}, { locale }) : m.connections_connect({}, { locale })}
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
