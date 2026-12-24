<script lang="ts">
import type { Connector } from "@neta-art/cohub";
import type { Locale } from "#lib/i18n/locale.ts";
import ConnectorForm from "./ConnectorForm.svelte";
import ConnectorScan from "./ConnectorScan.svelte";
import type { ConnectFlow } from "./connect-flow.svelte.ts";

const {
	flow,
	connectors,
	redirectUri,
	locale,
}: {
	flow: ConnectFlow;
	connectors: readonly Connector[];
	redirectUri: string;
	locale: Locale;
} = $props();

const step = $derived(flow.step);
</script>

{#if step?.kind === "scan"}
	{#key step.scan.url}
		<ConnectorScan
			id="connect-{step.connector.id}"
			connector={step.connector}
			scan={step.scan}
			{locale}
			pending={flow.pending}
			onSubmitCode={(code) => flow.submitCode(code)}
			onRestart={() => flow.restartScan()}
			onCancel={() => flow.cancel()}
		/>
	{/key}
{:else if step?.kind === "form"}
	{#key `${step.connector.id}:${step.connection?.id ?? ""}`}
		<ConnectorForm
			id="connect-{step.connector.id}"
			connector={step.connector}
			connection={step.connection}
			{connectors}
			{redirectUri}
			{locale}
			pending={flow.pending}
			error={flow.error}
			notEnabled={flow.notEnabled}
			onSubmit={(fields, scopes) => flow.submitFields(fields, scopes)}
			onCancel={() => flow.cancel()}
		/>
	{/key}
{/if}
