<script lang="ts">
import {
	CONNECTION_AUTHORIZATION_PARAM,
	CONNECTION_ERROR_PARAM,
	type Connection,
	type ConnectionsChangedEvent,
	type ConnectorId,
} from "@neta-art/cohub";
import { onDestroy, untrack } from "svelte";
import { ensureAuth } from "#lib/auth.ts";
import ListHeader from "#lib/components/list-page/ListHeader.svelte";
import ConnectionsPanel, {
	type ConnectionsNotice,
} from "#lib/features/connections/ConnectionsPanel.svelte";
import {
	type ConnectionScan,
	followScan,
	type ScanUpdate,
} from "#lib/features/connections/connection-scan.ts";
import {
	connectionErrorText,
	connectionName,
	createFailedText,
	scanFailedText,
} from "#lib/features/connections/connector-copy.ts";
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
const redirectUri = $derived(data?.redirectUri ?? "");
const loadError = $derived(
	!data && account.connections.error
		? m.connections_load_failed({}, { locale })
		: "",
);

let busy = $state<{ id: string; kind: "reconnect" | "disconnect" } | null>(
	null,
);
let connecting = $state<ConnectorId | null>(null);
let editing = $state<{
	connector: ConnectorId;
	connection: Connection | null;
} | null>(null);
let scan = $state<ConnectionScan | null>(null);
let notice = $state<ConnectionsNotice | null>(null);
const completed = new Set<string>();
let following: ReturnType<typeof followScan> | null = null;
let scanRun = 0;

const connectorOf = (id: ConnectorId) =>
	connectors.find((item) => item.id === id);
const returnTo = () => `${window.location.origin}/spaces/connections`;
const scopesOf = (connection: Connection) =>
	connection.scopes.filter((scope) =>
		connectorOf(connection.connector)?.scopes.supported.includes(scope),
	);
const failure = (caught: unknown, fallback: string, connector?: ConnectorId) =>
	connectionErrorText(caught, fallback, locale, connector);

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

onDestroy(unfollowScan);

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
		notice = connectedNotice(connection);
	} catch (caught) {
		notice = {
			tone: "error",
			text: failure(caught, m.connections_complete_failed({}, { locale })),
		};
	}
}

function connectedNotice(connection: Connection): ConnectionsNotice {
	return {
		tone: "success",
		text: m.connections_connected(
			{
				connector: connectionName(connection, locale),
				account: connection.label,
			},
			{ locale },
		),
	};
}

async function authorize(
	connector: ConnectorId,
	options: {
		scopes?: string[];
		fields?: Record<string, string>;
		connection?: string;
	} = {},
) {
	connecting = connector;
	try {
		const authorization = await sdk.connections.authorize({
			connector,
			...options,
			returnTo: returnTo(),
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

function unfollowScan() {
	scanRun += 1;
	following?.stop();
	following = null;
}

function closePanel() {
	unfollowScan();
	scan = null;
	editing = null;
}

async function startScan(
	connector: ConnectorId,
	connection: Connection | null,
) {
	const restarting =
		scan?.connector === connector && scan.connection?.id === connection?.id;
	if (restarting) unfollowScan();
	else closePanel();
	const run = scanRun;
	notice = null;
	connecting = connector;
	if (connection) busy = { id: connection.id, kind: "reconnect" };
	try {
		const authorization = await sdk.connections.authorize({ connector });
		if (run !== scanRun) return;
		scan = {
			connector,
			connection,
			url: authorization.url,
			step: "pending",
			sending: false,
			error: "",
		};
		following = followScan(sdk.connections, authorization, applyScan);
	} catch (caught) {
		if (run !== scanRun) return;
		const text = failure(caught, m.connections_start_failed({}, { locale }));
		if (scan) scan = { ...scan, step: "failed", sending: false, error: text };
		else notice = { tone: "error", text };
	} finally {
		connecting = null;
		if (connection) busy = null;
	}
}

function applyScan(update: ScanUpdate) {
	if (!scan) return;
	if (update.state === "completed") {
		upsert(update.connection);
		void account.connections.load({ force: true });
		closePanel();
		notice = connectedNotice(update.connection);
		return;
	}
	if (update.state === "failed") {
		following = null;
		scan = {
			...scan,
			step: "failed",
			sending: false,
			error: scanFailedText(update.reason, locale),
		};
		return;
	}
	const problem =
		update.problem === "code_rejected"
			? m.connections_qr_code_rejected({}, { locale })
			: update.problem === "code_unsent"
				? m.connections_qr_code_unsent({}, { locale })
				: "";
	scan = { ...scan, step: update.state, sending: false, error: problem };
}

function submitScanCode(code: string) {
	if (!scan || !following) return;
	scan = { ...scan, sending: true, error: "" };
	void following.submitCode(code);
}

function restartScan() {
	if (scan) void startScan(scan.connector, scan.connection);
}

function connect(connector: ConnectorId) {
	if (connecting) return;
	const target = connectorOf(connector);
	if (target?.connect === "qr") {
		void startScan(connector, null);
		return;
	}
	closePanel();
	notice = null;
	if (target?.fields.length) editing = { connector, connection: null };
	else void authorize(connector);
}

async function reconnect(connection: Connection) {
	if (connecting) return;
	const target = connectorOf(connection.connector);
	if (target?.connect === "qr") {
		await startScan(connection.connector, connection);
		return;
	}
	closePanel();
	notice = null;
	if (target?.fields.length) {
		editing = { connector: connection.connector, connection };
		return;
	}
	busy = { id: connection.id, kind: "reconnect" };
	await authorize(connection.connector, { scopes: scopesOf(connection) });
	busy = null;
}

async function submitFields(fields: Record<string, string>) {
	const target = editing;
	const connector = target && connectorOf(target.connector);
	if (!target || !connector) return;
	const reuse = target.connection ? { connection: target.connection.id } : {};
	if (connector.connect === "oauth") {
		await authorize(connector.id, {
			fields,
			...reuse,
			scopes: target.connection ? scopesOf(target.connection) : undefined,
		});
		return;
	}
	connecting = connector.id;
	try {
		const connection = await sdk.connections.create({
			connector: connector.id,
			fields,
			...reuse,
		});
		upsert(connection);
		editing = null;
		notice = connectedNotice(connection);
	} catch (caught) {
		notice = {
			tone: "error",
			text: failure(
				caught,
				createFailedText(connector.id, locale),
				connector.id,
			),
		};
	} finally {
		connecting = null;
	}
}

async function disconnect(connection: Connection) {
	const name = connectionName(connection, locale);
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
		if ((scan ?? editing)?.connection?.id === connection.id) closePanel();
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
				{editing}
				{scan}
				{redirectUri}
				onConnect={connect}
				onReconnect={(connection) => void reconnect(connection)}
				onDisconnect={(connection) => void disconnect(connection)}
				onSubmitFields={(fields) => void submitFields(fields)}
				onSubmitCode={submitScanCode}
				onRestartScan={restartScan}
				onCancel={closePanel}
				onDismiss={() => (notice = null)}
			/>
		</div>
	</div>
</section>
