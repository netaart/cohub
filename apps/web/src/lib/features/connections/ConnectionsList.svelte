<script lang="ts">
import {
	type Connection,
	type Connector,
	connectionTitle,
} from "@neta-art/cohub";
import { Plus } from "lucide-svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ConnectorMark from "./ConnectorMark.svelte";
import {
	ADD_CONNECTION_HREF,
	connectionHref,
	connectionStatus,
	TONE_DOT,
} from "./connection-status.ts";
import {
	connectionCaption,
	connectorKind,
	connectorKindLabel,
} from "./connector-copy.ts";

const {
	connections,
	connectors,
	selectedId,
	loading,
	locale,
	variant,
}: {
	connections: Connection[];
	connectors: Connector[];
	selectedId: string | null;
	loading: boolean;
	locale: Locale;
	variant: "sidebar" | "page";
} = $props();

const kindOf = (connection: Connection) => {
	const connector = connectors.find((item) => item.id === connection.connector);
	return connector ? connectorKind(connector) : "account";
};
const groups = $derived(
	(["bot", "account"] as const)
		.map((kind) => ({
			kind,
			items: connections.filter((connection) => kindOf(connection) === kind),
		}))
		.filter(({ items }) => items.length > 0),
);
const sidebar = $derived(variant === "sidebar");
</script>

<nav class="flex min-h-0 flex-1 flex-col" aria-label={m.library_connections({}, { locale })}>
	<div class="flex shrink-0 items-center justify-between {sidebar ? 'px-3 pt-2 pb-1' : 'px-4 pt-4 pb-2'}">
		<span class="text-[12px] font-medium text-text-tertiary">{m.library_connections({}, { locale })}</span>
		<a
			href={ADD_CONNECTION_HREF}
			class="flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
			aria-label={m.connections_add({}, { locale })}
			title={m.connections_add({}, { locale })}
		>
			<Plus class="h-3.5 w-3.5" />{#if !sidebar}{m.connections_add({}, { locale })}{/if}
		</a>
	</div>
	<div class="min-h-0 flex-1 overflow-y-auto {sidebar ? 'px-1.5 pb-3' : 'px-2 pb-8'}">
		{#if loading && connections.length === 0}
			<div class="space-y-1 px-1.5 pt-1" aria-hidden="true">
				<div class="h-11 rounded-[6px] bg-bg-hover-strong"></div>
				<div class="h-11 rounded-[6px] bg-bg-hover-strong"></div>
			</div>
		{:else if connections.length === 0}
			<p class="px-2 py-3 text-[12px] leading-5 text-text-tertiary">{m.connections_empty_hint({}, { locale })}</p>
		{/if}
		{#each groups as { kind, items } (kind)}
			<h3 class="px-2 pt-3 pb-1 text-[11px] text-text-placeholder">{connectorKindLabel(kind, locale)}</h3>
			<ul class="flex flex-col gap-px">
				{#each items as connection (connection.id)}
					{@const status = connectionStatus(connection, locale)}
					{@const selected = connection.id === selectedId}
					<li>
						<a
							href={connectionHref(connection.id)}
							aria-current={selected ? "page" : undefined}
							class="flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 transition-colors {selected ? 'bg-bg-active' : 'hover:bg-bg-hover'}"
						>
							<span class="relative shrink-0">
								<UserAvatar name={connectionTitle(connection)} avatarUrl={connection.avatarUrl} seed={connection.accountId} size="sm" />
								<ConnectorMark connector={connection.connector} class="absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-[4px] ring-2 ring-bg-primary" />
							</span>
							<span class="min-w-0 flex-1">
								<span class="block truncate text-[13px] text-text-primary {selected ? 'font-medium' : ''}">{connectionTitle(connection)}</span>
								<span class="block truncate text-[11px] text-text-tertiary">{connectionCaption(connection, locale)}</span>
							</span>
							<span class="h-1.5 w-1.5 shrink-0 rounded-full {TONE_DOT[status.tone]}" title={status.label} aria-label={status.label}></span>
						</a>
					</li>
				{/each}
			</ul>
		{/each}
	</div>
</nav>
