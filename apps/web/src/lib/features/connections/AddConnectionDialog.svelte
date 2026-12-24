<script lang="ts">
import type { Connection, Connector, ConnectorId } from "@neta-art/cohub";
import { ArrowLeft } from "lucide-svelte";
import { untrack } from "svelte";
import Dialog from "#lib/components/Dialog.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ConnectorCatalog from "./ConnectorCatalog.svelte";
import ConnectPanel from "./ConnectPanel.svelte";
import { ConnectFlow } from "./connect-flow.svelte.ts";
import { CONNECTIONS_HREF } from "./connection-status.ts";
import { type ConnectorKind, connectorName } from "./connector-copy.ts";

const {
	open,
	connectors,
	redirectUri,
	kind = null,
	initial = null,
	locale,
	onClose,
	onConnected,
}: {
	open: boolean;
	connectors: Connector[];
	redirectUri: string;
	kind?: ConnectorKind | null;
	initial?: Connector | null;
	locale: Locale;
	onClose: () => void;
	onConnected: (connection: Connection) => void;
} = $props();

const flow = new ConnectFlow({
	locale: () => locale,
	returnTo: () => `${window.location.origin}${CONNECTIONS_HREF}`,
	onConnected: (connection) => onConnected(connection),
});

let picked = $state<ConnectorId | null>(null);
const step = $derived(flow.step);
const title = $derived(
	step
		? m.connections_form_title(
				{ connector: connectorName(step.connector.id, locale) },
				{ locale },
			)
		: kind === "bot"
			? m.connections_add_bot({}, { locale })
			: m.connections_add({}, { locale }),
);

$effect(() => {
	if (!open || !initial) return;
	const connector = initial;
	untrack(() => pick(connector));
});

function pick(connector: Connector) {
	picked = connector.id;
	void flow.start(connector);
}

function close() {
	flow.cancel();
	onClose();
}
</script>

<Dialog {open} onClose={close} {title} maxWidth="520px" maxHeight="80vh">
	<div class="p-4">
		{#if step}
			<button
				type="button"
				class="-ml-1 mb-3 inline-flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
				onclick={() => flow.cancel()}
			>
				<ArrowLeft class="h-3.5 w-3.5" />{m.connections_back({}, { locale })}
			</button>
			<ConnectPanel {flow} {connectors} {redirectUri} {locale} />
		{:else}
			<ConnectorCatalog
				{connectors}
				{kind}
				{locale}
				pending={flow.pending ? picked : null}
				onPick={pick}
			/>
			{#if flow.error}
				<p class="mt-3 text-[12px] leading-5 text-error-soft" role="alert">{flow.error}</p>
			{/if}
		{/if}
	</div>
</Dialog>
