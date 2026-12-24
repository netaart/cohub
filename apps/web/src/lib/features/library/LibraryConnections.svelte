<script lang="ts">
import {
	CONNECTION_AUTHORIZATION_PARAM,
	CONNECTION_ERROR_PARAM,
	type Connection,
	type Connector,
	connectionTitle,
} from "@neta-art/cohub";
import { CircleAlert, CircleCheck, X } from "lucide-svelte";
import { onMount, untrack } from "svelte";
import { ensureAuth } from "#lib/auth.ts";
import ListHeader from "#lib/components/list-page/ListHeader.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import AddConnectionDialog from "#lib/features/connections/AddConnectionDialog.svelte";
import ConnectionDetail from "#lib/features/connections/ConnectionDetail.svelte";
import ConnectionsList from "#lib/features/connections/ConnectionsList.svelte";
import ConnectorCatalog from "#lib/features/connections/ConnectorCatalog.svelte";
import {
	CONNECTIONS_HREF,
	connectionHref,
} from "#lib/features/connections/connection-status.ts";
import {
	upsertConnection,
	watchConnections,
} from "#lib/features/connections/connections-sync.ts";
import {
	connectionErrorText,
	connectionName,
} from "#lib/features/connections/connector-copy.ts";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { useCompactShell } from "#lib/layout/compact-shell.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { uiState } from "#lib/stores/ui.svelte.ts";
import { goto } from "$app/navigation";
import { page } from "$app/state";
import LibraryTabs from "./LibraryTabs.svelte";

type Notice = { tone: "pending" | "success" | "error"; text: string };

const locale = $derived(getLocale());
const compact = $derived(useCompactShell());
const listInSidebar = $derived(!compact && !uiState.leftSidebarCollapsed);
const data = $derived(account.connections.data);
const connections = $derived(data?.connections ?? []);
const connectors = $derived(data?.connectors ?? []);
const redirectUri = $derived(data?.redirectUri ?? "");
const selectedId = $derived(page.url.searchParams.get("connection"));
const selected = $derived(
	connections.find((connection) => connection.id === selectedId) ?? null,
);
const addParam = $derived(page.url.searchParams.get("add"));
const adding = $derived(addParam !== null);
const startWith = $derived(
	connectors.find((connector) => connector.id === addParam) ?? null,
);

let notice = $state<Notice | null>(null);
let justConnected = $state<string | null>(null);
const completed = new Set<string>();

onMount(() => watchConnections());

function navigate(href: string) {
	void goto(href, { replace: true, reset: false });
}

function open(connection: Connection) {
	navigate(connectionHref(connection.id));
}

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
	navigate(`${url.pathname}${url.search}`);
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
		upsertConnection(connection);
		connected(connection);
	} catch (caught) {
		notice = {
			tone: "error",
			text: connectionErrorText(
				caught,
				m.connections_complete_failed({}, { locale }),
				locale,
			),
		};
	}
}

function connected(connection: Connection) {
	notice = {
		tone: "success",
		text: m.connections_connected(
			{
				connector: connectionName(connection, locale),
				account: connectionTitle(connection),
			},
			{ locale },
		),
	};
	justConnected = connection.id;
	open(connection);
}

function startAdding(connector: Connector) {
	navigate(`${CONNECTIONS_HREF}?add=${connector.id}`);
}

function closeAdding() {
	navigate(selected ? connectionHref(selected.id) : CONNECTIONS_HREF);
}
</script>

<svelte:head>
	<title>{selected ? `${connectionTitle(selected)} · ` : ""}{m.library_connections({}, { locale })} · Cohub</title>
</svelte:head>

<section class="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-bg-primary">
	{#if !listInSidebar && !selected}
		<div class="shrink-0">
			<ListHeader title={m.nav_tab_library({}, { locale })}>
				<LibraryTabs variant="header" />
			</ListHeader>
		</div>
	{/if}

	{#if notice}
		<div class="mx-auto mt-4 w-full max-w-2xl px-4 sm:px-6">
			<div
				class="flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12px] leading-5 {notice.tone === 'error' ? 'border-error-soft/30 bg-error-bg text-error-soft' : 'border-border-subtle bg-bg-surface text-text-secondary'}"
				role={notice.tone === "error" ? "alert" : "status"}
			>
				<span class="mt-0.5 shrink-0">
					{#if notice.tone === "pending"}<Spinner class="text-[12px]" />{:else if notice.tone === "success"}<CircleCheck class="h-3.5 w-3.5 text-success" />{:else}<CircleAlert class="h-3.5 w-3.5" />{/if}
				</span>
				<span class="min-w-0 flex-1 break-words">{notice.text}</span>
				{#if notice.tone !== "pending"}
					<button type="button" class="-my-1 -mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] opacity-70 hover:opacity-100" aria-label={m.connections_dismiss({}, { locale })} onclick={() => (notice = null)}>
						<X class="h-3.5 w-3.5" />
					</button>
				{/if}
			</div>
		</div>
	{/if}

	<div class="min-h-0 flex-1 overflow-y-auto">
		{#if selected}
			{#key selected.id}
				<ConnectionDetail
					connection={selected}
					connector={connectors.find((connector) => connector.id === selected.connector)}
					{connectors}
					{redirectUri}
					{locale}
					showBack={!listInSidebar}
					focusName={selected.id === justConnected}
					onRemoved={() => navigate(CONNECTIONS_HREF)}
				/>
			{/key}
		{:else if !data && account.connections.error}
			<p class="mx-auto mt-8 max-w-2xl px-6 text-[12px] text-error-soft">{m.connections_load_failed({}, { locale })}</p>
		{:else if !listInSidebar && connections.length > 0}
			<ConnectionsList {connections} {connectors} selectedId={null} loading={account.connections.loading} {locale} variant="page" />
		{:else}
			<div class="mx-auto w-full max-w-2xl px-4 pt-6 pb-12 sm:px-6 sm:pt-10">
				<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.connections_add({}, { locale })}</h1>
				<p class="mt-1 mb-5 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.connections_intro({}, { locale })}</p>
				{#if connectors.length > 0}
					<ConnectorCatalog {connectors} {locale} onPick={startAdding} />
				{:else if account.connections.loading}
					<div class="space-y-2" aria-hidden="true">
						<div class="h-14 rounded-md bg-bg-hover-strong"></div>
						<div class="h-14 rounded-md bg-bg-hover-strong"></div>
					</div>
				{/if}
			</div>
		{/if}
	</div>
</section>

<AddConnectionDialog
	open={adding}
	{connectors}
	{redirectUri}
	initial={startWith}
	{locale}
	onClose={closeAdding}
	onConnected={connected}
/>
