<script lang="ts">
import {
	CONNECTION_AUTHORIZATION_PARAM,
	CONNECTION_ERROR_PARAM,
	type Connection,
	type ConnectionsChangedEvent,
	type ConnectorId,
} from "@neta-art/cohub";
import { untrack } from "svelte";
import { ensureAuth } from "#lib/auth.ts";
import ListHeader from "#lib/components/list-page/ListHeader.svelte";
import ConnectionsPanel, {
	type ConnectionsNotice,
} from "#lib/features/connections/ConnectionsPanel.svelte";
import { connectionErrorText } from "#lib/features/connections/connector-copy.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useCompactShell } from "#lib/layout/compact-shell.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { uiState } from "#lib/stores/ui.svelte.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import LibraryTabs from "./LibraryTabs.svelte";

const locale = $derived(getLocale());
const showHeader = $derived(useCompactShell() || uiState.leftSidebarCollapsed);
const data = $derived(account.connections.data);
const connections = $derived(data?.connections ?? []);
const connectors = $derived(data?.connectors ?? []);
const loadError = $derived(
	!data && account.connections.error
		? m.connections_load_failed({}, { locale })
		: "",
);

let busy = $state<{ id: string; kind: "reconnect" | "disconnect" } | null>(
	null,
);
let connecting = $state<ConnectorId | null>(null);
let notice = $state<ConnectionsNotice | null>(null);
const completed = new Set<string>();

const connectorOf = (id: ConnectorId) =>
	connectors.find((item) => item.id === id);
const failure = (caught: unknown, fallback: string) =>
	connectionErrorText(caught, fallback, locale);

function upsert(connection: Connection) {
	account.connections.update((current) => ({
		...current,
		connections: current.connections.some((item) => item.id === connection.id)
			? current.connections.map((item) =>
					item.id === connection.id ? connection : item,
				)
			: [...current.connections, connection],
	}));
}

async function refresh(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.connections.load(options);
}

$effect(() => {
	void refresh();
	const stopEvents = sdk.onUserEvent((event) => {
		if (event.type !== "connections.changed") return;
		const next = event.payload as ConnectionsChangedEvent["payload"];
		account.connections.update((current) => ({ ...current, ...next }));
	});
	const stopGap = syncStatus.onGap(() => void refresh({ force: true }));
	return () => {
		stopEvents();
		stopGap();
	};
});

$effect(() => {
	const completionId = page.url.searchParams.get(
		CONNECTION_AUTHORIZATION_PARAM,
	);
	const error = page.url.searchParams.get(CONNECTION_ERROR_PARAM);
	if (!completionId && !error) return;
	untrack(() => {
		if (error) {
			clearReturnParams();
			notice = {
				tone: "error",
				text:
					error === "expired"
						? m.connections_expired({}, { locale })
						: m.connections_cancelled({}, { locale }),
			};
		} else if (completionId && !completed.has(completionId)) {
			completed.add(completionId);
			void complete(completionId);
		}
	});
});

function clearReturnParams() {
	const url = new URL(page.url.href);
	url.searchParams.delete(CONNECTION_AUTHORIZATION_PARAM);
	url.searchParams.delete(CONNECTION_ERROR_PARAM);
	void goto(`${url.pathname}${url.search}${url.hash}`, {
		replace: true,
		reset: false,
	});
}

async function complete(completionId: string) {
	notice = { tone: "pending", text: m.connections_completing({}, { locale }) };
	if (
		!(await ensureAuth({
			redirectPath: `${page.url.pathname}${page.url.search}`,
		}))
	)
		return;
	clearReturnParams();
	try {
		const connection = await sdk.connections.complete(completionId);
		upsert(connection);
		void account.connections.load({ force: true });
		notice = {
			tone: "success",
			text: m.connections_connected(
				{
					connector:
						connectorOf(connection.connector)?.name ?? connection.connector,
					account: connection.label,
				},
				{ locale },
			),
		};
	} catch (caught) {
		notice = {
			tone: "error",
			text: failure(caught, m.connections_complete_failed({}, { locale })),
		};
	}
}

async function connect(connector: ConnectorId, scopes?: string[]) {
	connecting = connector;
	try {
		const authorization = await sdk.connections.authorize({
			connector,
			scopes,
			returnTo: `${window.location.origin}/spaces/connections`,
		});
		window.location.assign(authorization.url);
	} catch (caught) {
		connecting = null;
		notice = {
			tone: "error",
			text: failure(caught, m.connections_start_failed({}, { locale })),
		};
	}
}

async function reconnect(connection: Connection) {
	busy = { id: connection.id, kind: "reconnect" };
	await connect(connection.connector, connection.scopes);
	busy = null;
}

async function disconnect(connection: Connection) {
	const name = connectorOf(connection.connector)?.name ?? connection.connector;
	if (
		!confirm(
			m.connections_disconnect_confirm(
				{ connector: name, account: connection.label },
				{ locale },
			),
		)
	)
		return;
	busy = { id: connection.id, kind: "disconnect" };
	try {
		const result = await sdk.connections.remove(connection.id);
		account.connections.update(() => result);
	} catch (caught) {
		notice = {
			tone: "error",
			text: failure(caught, m.connections_disconnect_failed({}, { locale })),
		};
	} finally {
		busy = null;
	}
}
</script>

<svelte:head>
	<title>{m.library_connections({}, { locale })} · Cohub</title>
</svelte:head>

<section class="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-bg-primary">
	{#if showHeader}
		<div class="shrink-0">
			<ListHeader title={m.nav_tab_library({}, { locale })}>
				<LibraryTabs variant="header" />
			</ListHeader>
		</div>
	{/if}
	<div class="min-h-0 flex-1 overflow-y-auto">
		<div class="mx-auto w-full max-w-2xl px-4 pt-5 pb-10 sm:px-6 sm:pt-8">
			<ConnectionsPanel
				{locale}
				{connections}
				{connectors}
				loading={account.connections.loading}
				{loadError}
				{notice}
				{busy}
				{connecting}
				onConnect={(connector) => void connect(connector)}
				onReconnect={(connection) => void reconnect(connection)}
				onDisconnect={(connection) => void disconnect(connection)}
				onDismiss={() => (notice = null)}
			/>
		</div>
	</div>
</section>
