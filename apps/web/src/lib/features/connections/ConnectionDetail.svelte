<script lang="ts">
import {
	CONNECTION_NAME_MAX_LENGTH,
	type Connection,
	type Connector,
	connectionTitle,
	isChannelConnectorId,
} from "@neta-art/cohub";
import { ArrowLeft, CircleAlert, ExternalLink, Unplug } from "lucide-svelte";
import { channelReasonText } from "#lib/channel-health.ts";
import Dialog from "#lib/components/Dialog.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { scopeSummary } from "#lib/features/space-settings/space-channel-copy.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { buildSpaceSettingsRoute } from "#lib/space-routes.ts";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";
import { ActivityFeed } from "./activity-feed.svelte.ts";
import ConnectionAccess from "./ConnectionAccess.svelte";
import ConnectionActivity from "./ConnectionActivity.svelte";
import ConnectionEvents from "./ConnectionEvents.svelte";
import ConnectionSetup from "./ConnectionSetup.svelte";
import ConnectorMark from "./ConnectorMark.svelte";
import ConnectPanel from "./ConnectPanel.svelte";
import { ConnectFlow } from "./connect-flow.svelte.ts";
import {
	CONNECTIONS_HREF,
	connectionHref,
	connectionStatus,
	TONE_DOT,
} from "./connection-status.ts";
import { upsertConnection } from "./connections-sync.ts";
import {
	connectionErrorText,
	connectionName,
	connectionService,
	connectorName,
} from "./connector-copy.ts";

const {
	connection,
	connector,
	connectors,
	redirectUri,
	locale,
	showBack,
	focusName = false,
	onRemoved,
}: {
	connection: Connection;
	connector: Connector | undefined;
	connectors: readonly Connector[];
	redirectUri: string;
	locale: Locale;
	showBack: boolean;
	focusName?: boolean;
	onRemoved: () => void;
} = $props();

const bot = $derived(isChannelConnectorId(connection.connector));
const feed = new ActivityFeed(() => (bot ? connection : null));
const events = $derived(bot ? (connector?.events ?? []) : []);
const status = $derived(connectionStatus(connection, locale));
const title = $derived(connectionTitle(connection));
const health = $derived(connection.health);
const failing = $derived(
	health && (health.state === "error" || health.state === "degraded")
		? health
		: null,
);
const settingUp = $derived(
	bot && connection.connector !== "github" && !health?.lastInboundAt,
);
const intentOff = $derived(
	connection.connector === "discord_bot" &&
		connection.settings.messageContent === "disabled",
);

let failure = $state("");
let saved = $state(false);
let removing = $state(false);
let confirmRemove = $state(false);
let revoking = $state<string | null>(null);

const flow = new ConnectFlow({
	locale: () => locale,
	returnTo: (target) =>
		`${window.location.origin}${connectionHref(target?.id ?? connection.id)}`,
	onConnected: () => {
		failure = "";
	},
});

const fail = (caught: unknown, fallback: string) => {
	failure = connectionErrorText(caught, fallback, locale, connection.connector);
};

let nameDraft = $derived(connection.name ?? "");

async function saveName() {
	const next = nameDraft.trim();
	if (next === (connection.name ?? "")) return;
	failure = "";
	try {
		upsertConnection(
			await sdk.connections.update(connection.id, { name: next || null }),
		);
		saved = true;
		setTimeout(() => (saved = false), 1500);
	} catch (caught) {
		nameDraft = connection.name ?? "";
		fail(caught, m.connections_rename_failed({}, { locale }));
	}
}

async function revoke(spaceId: string) {
	revoking = spaceId;
	failure = "";
	try {
		upsertConnection(
			await sdk.connections.removeChannel(connection.id, spaceId),
		);
	} catch (caught) {
		fail(caught, m.space_failed_channel_unbind({}, { locale }));
	} finally {
		revoking = null;
	}
}

async function remove() {
	removing = true;
	failure = "";
	try {
		const remaining = await sdk.connections.remove(connection.id, {
			unbindChannels: connection.channels.length > 0,
		});
		account.connections.update(() => remaining);
		confirmRemove = false;
		onRemoved();
	} catch (caught) {
		fail(caught, m.connections_disconnect_failed({}, { locale }));
	} finally {
		removing = false;
	}
}

function reconnect(options: { scopes?: string[]; edit?: boolean } = {}) {
	if (!connector) return;
	failure = "";
	void flow.reconnect(connector, connection, options);
}

$effect(() => {
	if (flow.error) failure = flow.error;
});
</script>

{#snippet section(heading: string, body: import("svelte").Snippet)}
	<section class="border-t border-border-subtle py-5">
		<h2 class="mb-3 text-[13px] font-medium text-text-primary">{heading}</h2>
		{@render body()}
	</section>
{/snippet}

<article class="mx-auto w-full max-w-2xl px-4 pt-4 pb-12 sm:px-6 sm:pt-8">
	{#if showBack}
		<a href={CONNECTIONS_HREF} class="-ml-1.5 mb-3 inline-flex h-8 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-tertiary hover:bg-bg-hover hover:text-text-secondary">
			<ArrowLeft class="h-3.5 w-3.5" />{m.library_connections({}, { locale })}
		</a>
	{/if}

	<header class="flex items-start gap-3 pb-5">
		<span class="relative mt-0.5 shrink-0">
			<UserAvatar name={title} avatarUrl={connection.avatarUrl} seed={connection.accountId} size="lg" />
			<ConnectorMark connector={connection.connector} class="absolute -right-1 -bottom-1 h-5 w-5 rounded-[6px] ring-2 ring-bg-primary" />
		</span>
		<div class="min-w-0 flex-1">
			<input
				bind:value={nameDraft}
				{@attach (node) => {
					if (focusName) node.focus();
				}}
				placeholder={connection.label}
				maxlength={CONNECTION_NAME_MAX_LENGTH}
				aria-label={m.connections_name_label({}, { locale })}
				title={m.connections_name_hint({}, { locale })}
				class="-mx-1.5 w-full rounded-[5px] border border-transparent bg-transparent px-1.5 py-0.5 text-[18px] font-semibold tracking-tight text-text-primary outline-none transition-colors placeholder:text-text-primary hover:border-border-subtle focus:border-brand/50 focus:bg-bg-input"
				onblur={() => void saveName()}
				onkeydown={(event) => {
					if (event.key === "Enter") event.currentTarget.blur();
					if (event.key === "Escape") {
						nameDraft = connection.name ?? "";
						event.currentTarget.blur();
					}
				}}
			/>
			<p class="mt-0.5 truncate text-[12px] text-text-tertiary">
				{[connectionName(connection, locale), connection.name ? connection.label : null].filter(Boolean).join(" · ")}
				{#if connection.settings.appId}<span aria-hidden="true">·</span> <span class="font-mono">{connection.settings.appId}</span>{:else if connection.settings.clientId && connection.settings.clientId !== connection.label}<span aria-hidden="true">·</span> <span class="font-mono">{connection.settings.clientId}</span>{/if}
				<span class="ml-1 text-success-soft transition-opacity {saved ? 'opacity-100' : 'opacity-0'}" role="status">{saved ? m.space_channel_saved({}, { locale }) : ""}</span>
			</p>
		</div>
		<span class="mt-1.5 inline-flex shrink-0 items-center gap-1.5 text-[12px] text-text-secondary">
			<span class="h-1.5 w-1.5 rounded-full {TONE_DOT[status.tone]}" aria-hidden="true"></span>{status.label}
		</span>
	</header>

	{#if connection.status !== "active"}
		<div class="mb-5 flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning-bg px-3 py-2.5 text-[12px] leading-5 text-warning-soft" role="alert">
			<span class="min-w-0 flex-1">{m.connections_reauth_hint({ connector: connectionService(connection, locale) }, { locale })}</span>
			<button type="button" class="primary-key h-8 shrink-0 px-3 text-[12px]" disabled={flow.pending} onclick={() => reconnect({ edit: connector?.connect === "credentials" })}>
				{#if flow.pending}<Spinner class="text-[12px]" />{/if}{m.connections_reconnect({}, { locale })}
			</button>
		</div>
	{:else if failing}
		<div class="mb-5 flex flex-wrap items-center gap-3 rounded-md border border-error-soft/30 bg-error-bg px-3 py-2.5 text-[12px] leading-5 text-error-soft" role="alert">
			<CircleAlert class="h-3.5 w-3.5 shrink-0" />
			<span class="min-w-0 flex-1 break-words">
				{channelReasonText(failing.reasonCode, locale) ?? m.channel_health_error({}, { locale })}
				{#if failing.detail}<span class="block truncate text-text-tertiary" title={failing.detail}>{failing.detail}</span>{/if}
			</span>
			{#if failing.meta?.fixUrl}
				<a href={failing.meta.fixUrl} target="_blank" rel="noopener noreferrer" class="secondary-key h-8 shrink-0 px-3 text-[12px]">{m.connections_fix_permission({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
			{/if}
		</div>
	{:else if intentOff}
		<div class="mb-5 rounded-md border border-warning/30 bg-warning-bg px-3 py-2.5 text-[12px] leading-5 text-warning-soft" role="status">
			{m.connections_intent_off({}, { locale })}
		</div>
	{/if}

	{#if failure && !flow.notEnabled}
		<p class="mb-4 text-[12px] leading-5 break-words text-error-soft" role="alert">{failure}</p>
	{/if}

	{#if settingUp}
		{#snippet setup()}<ConnectionSetup {connection} {locale} />{/snippet}
		{@render section(m.connections_section_setup({}, { locale }), setup)}
	{/if}

	{#if bot}
		{#snippet usage()}
			{#if connection.channels.length === 0}
				<p class="text-[12px] leading-5 text-text-tertiary">{connection.connector === "github" ? m.connections_github_usage({}, { locale }) : m.connections_usage_none({}, { locale })}</p>
			{:else}
				<ul class="flex flex-col">
					{#each connection.channels as channel (channel.spaceId)}
						<li class="-mx-2 flex items-center gap-3 rounded-[6px] px-2 py-1.5 hover:bg-bg-hover">
							<a href={`${buildSpaceSettingsRoute(channel.spaceId)}#channels`} class="min-w-0 flex-1">
								<span class="block truncate text-[13px] text-text-primary">{channel.spaceName}</span>
								<span class="block truncate text-[12px] text-text-tertiary">{scopeSummary(channel.scope, locale, connection.connector === "github")}</span>
							</a>
							<button
								type="button"
								class="h-8 shrink-0 rounded-[5px] px-2 text-[12px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft disabled:opacity-50"
								disabled={revoking !== null}
								onclick={() => void revoke(channel.spaceId)}
							>
								{#if revoking === channel.spaceId}<Spinner class="text-[12px]" />{:else}{m.connections_usage_remove({}, { locale })}{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		{/snippet}
		{@render section(m.connections_section_usage({}, { locale }), usage)}
	{:else}
		{#snippet agentUse()}
			<p class="text-[12px] leading-5 text-text-tertiary">
				{m.connections_usage_agents({}, { locale })}
				{connection.lastUsedAt ? m.connections_last_used({ time: formatCompactAbsoluteTime(connection.lastUsedAt) }, { locale }) : m.connections_never_used({}, { locale })}
			</p>
		{/snippet}
		{@render section(m.connections_section_usage({}, { locale }), agentUse)}
	{/if}

	{#if connector}
		{#snippet access()}
			<ConnectionAccess
				{connection}
				{connector}
				{connectors}
				{locale}
				pending={flow.pending}
				notEnabled={flow.step ? null : flow.notEnabled}
				onGrant={(scopes) => reconnect({ scopes })}
				onEdit={() => reconnect({ edit: true })}
				onRecheck={() => reconnect()}
			/>
		{/snippet}
		{@render section(m.connections_section_access({}, { locale }), access)}
	{/if}

	{#if events.length > 0}
		{#snippet heard()}<ConnectionEvents {connection} {events} activity={feed.activity} {locale} />{/snippet}
		{@render section(m.connections_section_events({}, { locale }), heard)}
	{/if}

	{#if bot}
		{#snippet activity()}<ConnectionActivity activity={feed.activity} failed={feed.failed} {locale} />{/snippet}
		{@render section(m.connections_section_activity({}, { locale }), activity)}
	{/if}

	<section class="border-t border-border-subtle pt-5">
		<button
			type="button"
			class="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-[5px] px-2 text-[12px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft"
			onclick={() => (confirmRemove = true)}
		>
			<Unplug class="h-3.5 w-3.5" />{m.connections_disconnect({ account: title }, { locale })}
		</button>
	</section>
</article>

<Dialog open={confirmRemove} onClose={() => (confirmRemove = false)} title={m.connections_disconnect({ account: title }, { locale })} maxWidth="420px">
	<div class="space-y-3 p-4 text-[13px] leading-5 text-text-secondary">
		<p>{m.connections_disconnect_confirm({ connector: connectorName(connection.connector, locale, connection.settings.brand), account: title }, { locale })}</p>
		{#if connection.channels.length > 0}
			<p>{m.connections_disconnect_spaces({ count: connection.channels.length }, { locale })}</p>
			<ul class="list-disc pl-5 text-text-primary">
				{#each connection.channels as channel (channel.spaceId)}<li>{channel.spaceName}</li>{/each}
			</ul>
		{/if}
	</div>
	{#snippet footer()}
		<div class="flex justify-end gap-2 border-t border-border-subtle px-4 py-3">
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => (confirmRemove = false)}>{m.common_cancel({}, { locale })}</button>
			<button type="button" class="danger-key h-10 px-3 text-[12px] sm:h-8" disabled={removing} onclick={() => void remove()}>
				{#if removing}<Spinner class="text-[12px]" />{/if}
				{connection.channels.length > 0 ? m.connections_disconnect_everywhere({}, { locale }) : m.connections_disconnect_action({}, { locale })}
			</button>
		</div>
	{/snippet}
</Dialog>

<Dialog open={flow.step !== null} onClose={() => flow.cancel()} title={m.connections_form_title({ connector: connectionName(connection, locale) }, { locale })} maxWidth="520px" maxHeight="80vh">
	<div class="p-4"><ConnectPanel {flow} {connectors} {redirectUri} {locale} /></div>
</Dialog>
