<script lang="ts">
import {
	type Connection,
	type Connector,
	type ConnectorCapability,
	feishuScopeImport,
} from "@neta-art/cohub";
import { Check } from "lucide-svelte";
import type { Snippet } from "svelte";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import CopyButton from "./CopyButton.svelte";
import { accessFor, accessSummary } from "./capabilities.ts";
import { brandName } from "./connector-copy.ts";
import { feishuConsole } from "./connector-guide.ts";

const {
	connection,
	connectors,
	capabilities,
	scopes,
	pending,
	checking,
	locale,
	onReturn,
	actions,
}: {
	connection: Connection;
	connectors: readonly Connector[];
	capabilities: readonly ConnectorCapability[];
	scopes: readonly string[];
	pending: boolean;
	checking: boolean;
	locale: Locale;
	onReturn: () => void;
	actions?: Snippet;
} = $props();

const importText = $derived(
	JSON.stringify(feishuScopeImport(connectors, scopes), null, 2),
);
let opened = $state(false);
let copied = $state(false);

function open() {
	const copying = copyTextToClipboard(importText);
	const site = feishuConsole(connection.settings);
	window.open(site.scopes ?? site.app, "_blank", "noopener");
	opened = true;
	copying.then(
		() => (copied = true),
		() => (copied = false),
	);
}
</script>

<svelte:window
	onfocus={() => {
		if (opened) onReturn();
	}}
/>

<div class="flex flex-col gap-2 rounded-md border border-border-subtle px-3 py-2.5 text-[12px] leading-[18px]">
	<p class="text-text-secondary">{m.connections_enable_first({ access: accessSummary(capabilities, accessFor(capabilities, scopes), locale) || scopes.join(", ") }, { locale })}</p>
	<ol class="flex flex-col gap-1 text-text-tertiary">
		<li class="flex min-h-8 items-center gap-2">
			<span class="step">{#if copied}<Check class="h-3 w-3 text-success-soft" />{:else}1{/if}</span>
			<span class="min-w-0 flex-1">{m.connections_enable_step_import({}, { locale })}</span>
			<CopyButton label={m.connections_copy_import({}, { locale })} text={importText} {locale} />
		</li>
		<li class="flex min-h-8 items-center gap-2">
			<span class="step">2</span>
			<span class="min-w-0 flex-1">{m.connections_enable_step_publish({}, { locale })}</span>
			{#if opened && checking}<span class="inline-flex items-center gap-1.5"><Spinner class="text-[11px]" />{m.connections_enable_waiting({}, { locale })}</span>{/if}
		</li>
	</ol>
</div>
<div class="flex flex-wrap items-start gap-3">
	<button type="button" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={pending} onclick={open}>
		{m.connections_enable_open({ brand: brandName(connection.settings.brand ?? "feishu", locale) }, { locale })}
	</button>
	{@render actions?.()}
</div>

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
	}
</style>
