<script lang="ts" module>
export type ConnectionsNotice = {
	tone: "pending" | "success" | "error";
	text: string;
};
</script>

<script lang="ts">
import type { Connection, Connector, ConnectorId } from "@neta-art/cohub";
import { CircleAlert, CircleCheck, X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ConnectionRow from "./ConnectionRow.svelte";
import ConnectorMark from "./ConnectorMark.svelte";
import { connectorDescription } from "./connector-copy.ts";

const {
	locale,
	connections,
	connectors,
	loading,
	loadError,
	notice,
	busy,
	connecting,
	onConnect,
	onReconnect,
	onDisconnect,
	onDismiss,
}: {
	locale: Locale;
	connections: Connection[];
	connectors: Connector[];
	loading: boolean;
	loadError: string;
	notice: ConnectionsNotice | null;
	busy: { id: string; kind: "reconnect" | "disconnect" } | null;
	connecting: ConnectorId | null;
	onConnect: (connector: ConnectorId) => void;
	onReconnect: (connection: Connection) => void;
	onDisconnect: (connection: Connection) => void;
	onDismiss: () => void;
} = $props();
</script>

	<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.library_connections({}, { locale })}</h1>
	<p class="mt-1 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.connections_intro({}, { locale })}</p>

	{#if notice}
		<div
			class="mt-4 flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12px] leading-5 {notice.tone === 'error' ? 'border-error-soft/30 bg-error-bg text-error-soft' : 'border-border-subtle bg-bg-surface text-text-secondary'}"
			role={notice.tone === "error" ? "alert" : "status"}
		>
			<span class="mt-0.5 shrink-0">
				{#if notice.tone === "pending"}<Spinner class="text-[12px]" />{:else if notice.tone === "success"}<CircleCheck class="h-3.5 w-3.5 text-success" />{:else}<CircleAlert class="h-3.5 w-3.5" />{/if}
			</span>
			<span class="min-w-0 flex-1 break-words">{notice.text}</span>
			{#if notice.tone !== "pending"}
				<button
					type="button"
					class="-my-1 -mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] opacity-70 transition-opacity hover:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50"
					aria-label={m.connections_dismiss({}, { locale })}
					onclick={onDismiss}
				>
					<X class="h-3.5 w-3.5" />
				</button>
			{/if}
		</div>
	{/if}

	{#if loading}
		<div class="mt-5 space-y-2" aria-hidden="true">
			<div class="h-16 rounded-md bg-bg-hover-strong"></div>
			<div class="h-16 rounded-md bg-bg-hover-strong"></div>
		</div>
	{:else if loadError}
		<div class="mt-6 rounded-md border border-error-soft/30 bg-error-bg p-3 text-[12px] break-words text-error-soft">{loadError}</div>
	{:else}
		{#if connections.length === 0}
			<div class="mt-2 border-b border-border-subtle py-6">
				<p class="text-[13px] text-text-secondary">{m.connections_empty({}, { locale })}</p>
				<p class="mt-0.5 text-[12px] text-text-tertiary">{m.connections_empty_hint({}, { locale })}</p>
			</div>
		{:else}
			<ul class="mt-2 divide-y divide-border-subtle border-b border-border-subtle">
				{#each connections as connection (connection.id)}
					<ConnectionRow
						{connection}
						connector={connectors.find((item) => item.id === connection.connector)}
						{locale}
						busy={busy?.id === connection.id ? busy.kind : null}
						onReconnect={() => onReconnect(connection)}
						onDisconnect={() => onDisconnect(connection)}
					/>
				{/each}
			</ul>
		{/if}

		<section class="pt-6">
			<h2 class="text-[13px] font-medium text-text-primary">{m.connections_available_heading({}, { locale })}</h2>
			<ul class="mt-1">
				{#each connectors as connector (connector.id)}
					<li class="flex items-center gap-3 py-3">
						<ConnectorMark connector={connector.id} class="h-9 w-9" />
						<div class="min-w-0 flex-1">
							<p class="text-[13px] font-medium text-text-primary">{connector.name}</p>
							<p class="mt-0.5 text-[12px] leading-[18px] text-text-tertiary">
								{connector.available ? connectorDescription(connector.id, locale) : m.connections_unavailable({}, { locale })}
							</p>
						</div>
						<button
							type="button"
							class="primary-key h-10 shrink-0 px-3 text-[12px] sm:h-8"
							disabled={!connector.available || connecting !== null}
							onclick={() => onConnect(connector.id)}
						>
							{#if connecting === connector.id}<Spinner class="text-[12px]" />{/if}
							{m.connections_connect({}, { locale })}
						</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
