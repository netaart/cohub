<script lang="ts">
import {
	type Connector,
	connectionTitle,
	type SpaceChannel,
	type SpaceChannelInput,
} from "@neta-art/cohub";
import { ChevronDown, ExternalLink } from "lucide-svelte";
import { tick } from "svelte";
import {
	channelHealthClass,
	channelHealthDetail,
	channelHealthLabel,
	channelHealthMessage,
	channelReasonText,
} from "#lib/channel-health.ts";
import ChannelModelPicker from "#lib/components/ChannelModelPicker.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import ConnectionAvatar from "#lib/features/connections/ConnectionAvatar.svelte";
import {
	CONNECTIONS_HREF,
	connectionHref,
} from "#lib/features/connections/connection-status.ts";
import { connectorName } from "#lib/features/connections/connector-copy.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ChatScopePicker from "./ChatScopePicker.svelte";
import {
	actionLabel,
	channelProblemText,
	requireMentionText,
	scopeSummary,
} from "./space-channel-copy.ts";
import {
	type ChannelDraft,
	type ChannelModel,
	channelDraft,
	channelPatch,
	channelProblem,
	mentionKey,
	type ScopeProblem,
} from "./space-channels.ts";

const {
	channel,
	spaceId,
	connector,
	owner,
	canManage,
	locale,
	onSave,
	onUnbind,
}: {
	channel: SpaceChannel;
	spaceId: string;
	connector: Connector | undefined;
	owner: boolean;
	canManage: boolean;
	locale: Locale;
	onSave: (input: SpaceChannelInput) => Promise<SpaceChannel>;
	onUnbind: () => Promise<void>;
} = $props();

let open = $state(false);
let opened = $state.raw<SpaceChannel | null>(null);
let draft = $state<ChannelDraft | null>(null);
let saving = $state(false);
let unbinding = $state(false);
let saved = $state(false);
let failure = $state("");
let scopeProblem = $state<ScopeProblem | null>(null);
let scopeField = $state<ReturnType<typeof ChatScopePicker> | null>(null);

const panelId = $derived(`channel-${channel.id}`);
const active = $derived(channel.connection.status === "active");
const name = $derived(connectorName(channel.connection.connector, locale));
const mailboxes = $derived(channel.connection.connector === "feishu");
const repositories = $derived(channel.connection.connector === "github");
const mention = $derived(mentionKey(channel.connection.connector));
const actions = $derived(
	connector?.actions.filter(
		(action) => !action.ownerOnly && (!mailboxes || action.channelAllowed),
	) ?? [],
);
const ownerEditable = $derived(canManage && owner);
const pending = $derived(
	opened && draft ? channelPatch(opened, draft, ownerEditable) : null,
);
const dirty = $derived(pending ? !pending.ok || pending.patch !== null : false);
const healthMessage = $derived(channelHealthMessage(channel.health));
const fixUrl = $derived(channel.health.meta?.fixUrl ?? null);
const waiting = $derived(
	active && channel.health.state === "ready" && !channel.health.lastInboundAt,
);
const title = $derived(connectionTitle(channel.connection));
const healthDetail = $derived(channelHealthDetail(channel.health));

function toggle() {
	open = !open;
	if (!open) return;
	opened = channel;
	draft = channelDraft(channel);
	touched();
}

function touched() {
	saved = false;
	failure = "";
	scopeProblem = null;
}

function setModel(model: ChannelModel | null) {
	if (!draft) return;
	draft.model = model;
	touched();
}

function toggleAction(action: string, allowed: boolean) {
	if (!draft) return;
	draft.actions = allowed
		? [...draft.actions, action]
		: draft.actions.filter((item) => item !== action);
}

async function save(event: SubmitEvent) {
	event.preventDefault();
	if (!pending || !draft || saving) return;
	touched();
	if (!pending.ok) {
		scopeProblem = pending.problem;
		scopeField?.focusChats();
		return;
	}
	if (!pending.patch) return;
	saving = true;
	let needsChats = false;
	try {
		const next = await onSave(pending.patch);
		opened = next;
		draft = channelDraft(next);
		saved = true;
	} catch (caught) {
		const problem = channelProblem(caught);
		failure = channelProblemText(
			problem,
			m.space_channel_save_failed({}, { locale }),
			locale,
		);
		needsChats = problem.kind === "every_chat_taken" && draft.scope.every;
	} finally {
		saving = false;
	}
	if (!needsChats || !draft) return;
	draft.scope.every = false;
	await tick();
	scopeField?.focusChats();
}

async function unbind() {
	if (unbinding) return;
	const question = m.space_channel_unbind_confirm({ name: title }, { locale });
	if (!window.confirm(question)) return;
	touched();
	unbinding = true;
	try {
		await onUnbind();
	} catch (caught) {
		failure = channelProblemText(
			channelProblem(caught),
			m.space_failed_channel_unbind({}, { locale }),
			locale,
		);
	} finally {
		unbinding = false;
	}
}
</script>

<li>
	<button
		type="button"
		class="flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand/50"
		aria-expanded={open}
		aria-controls={panelId}
		onclick={toggle}
	>
		<ConnectionAvatar connector={channel.connection.connector} name={title} avatarUrl={channel.connection.avatarUrl} seed={channel.connection.id} size="md" />
		<span class="min-w-0 flex-1">
			<span class="block truncate text-[13px] font-medium text-text-primary">{title}</span>
			<span class="block truncate text-[12px] text-text-tertiary">{name} · {mailboxes ? channel.scope?.join(", ") : scopeSummary(channel.scope, locale, repositories)}</span>
		</span>
		{#if waiting}
			<span class="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-warning-bg px-1.5 py-0.5 text-[10px] font-medium text-warning-soft ring-1 ring-warning-soft/25">
				{mailboxes || repositories ? m.connections_waiting_event({}, { locale }) : m.connections_status_waiting({}, { locale })}
			</span>
		{:else if active}
			<span class={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ${channelHealthClass(channel.health.state)}`}>
				{channelHealthLabel(channel.health, { bound: true }, locale)}
			</span>
		{:else}
			<span class="tag shrink-0 whitespace-nowrap" data-tone="warning">{m.connections_status_needs_reauth({}, { locale })}</span>
		{/if}
		<ChevronDown class="h-4 w-4 shrink-0 text-text-tertiary transition-transform duration-150 motion-reduce:transition-none {open ? 'rotate-180' : ''}" aria-hidden="true" />
	</button>

	{#if !active}
		<p class="px-3 pb-2.5 text-[12px] leading-5 text-text-secondary sm:pl-14">
			{m.connections_reauth_hint({ connector: name }, { locale })}
			<a href={owner ? connectionHref(channel.connectionId) : CONNECTIONS_HREF} class="text-text-primary underline underline-offset-2 hover:text-brand">{m.library_connections({}, { locale })}</a>
		</p>
	{:else if healthMessage}
		<p class="px-3 pb-2.5 text-[12px] leading-4 break-words text-error-soft sm:pl-14" title={healthDetail ?? undefined}>
			{channelReasonText(channel.health.reasonCode, locale) ?? healthMessage}{#if healthDetail}{" "}<span class="text-text-tertiary">· {healthDetail}</span>{/if}
			{#if fixUrl}
				<a href={fixUrl} target="_blank" rel="noopener noreferrer" class="ml-1 inline-flex items-center gap-0.5 text-text-primary underline underline-offset-2">{m.connections_fix_permission({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
			{/if}
		</p>
	{:else if waiting && !repositories && !mailboxes}
		<p class="px-3 pb-2.5 text-[12px] leading-5 text-text-tertiary sm:pl-14">
			{channel.connection.connector === "feishu_bot" ? m.space_channel_waiting_feishu({}, { locale }) : m.space_channel_waiting({}, { locale })}
			{#if owner}
				<a href={connectionHref(channel.connectionId)} class="ml-1 text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.space_channel_setup_steps({}, { locale })}</a>
			{/if}
		</p>
	{/if}

	{#if open && draft}
		<form id={panelId} class="space-y-4 border-t border-border-subtle bg-bg-code px-3 py-4 sm:pl-14" aria-label={channel.connection.label} oninput={touched} onsubmit={save}>
			{#if mailboxes}
				<p class="text-[12px] leading-5 text-text-secondary">{m.connections_mail_events({}, { locale })}</p>
			{:else if repositories}
				<p class="text-[12px] leading-5 text-text-secondary">{m.connections_github_events({}, { locale })}</p>
			{:else}
				<div role="group" aria-labelledby="{panelId}-model">
					<div id="{panelId}-model" class="text-[13px] text-text-primary">{m.space_channel_model({}, { locale })}</div>
					<div class="mt-2">
						<ChannelModelPicker model={draft.model} disabled={!canManage} {saving} onSelect={setModel} />
					</div>
				</div>
			{/if}

			{#if mention}
				<label class="flex min-h-6 items-center gap-2 text-[13px] text-text-primary">
					<input type="checkbox" bind:checked={draft.requireMention} disabled={!canManage || saving} class="shrink-0 disabled:opacity-50" />
					<span class="min-w-0">{requireMentionText(channel.connection.connector, locale)}</span>
				</label>
			{/if}

			{#if ownerEditable}
				<ChatScopePicker {repositories} {mailboxes} bind:this={scopeField} id={panelId} connectionId={channel.connectionId} {spaceId} bind:scope={draft.scope} problem={scopeProblem} disabled={saving} {locale} />
				{#if actions.length > 0}
					<fieldset disabled={saving} class="min-w-0">
						<legend class="text-[13px] text-text-primary">{m.space_channel_actions({}, { locale })}</legend>
						<ul class="mt-2 grid max-h-72 gap-x-3 overflow-y-auto sm:grid-cols-2">
							{#each actions as action (action.name)}
								<li>
									<label class="flex min-h-9 cursor-pointer items-center gap-2 text-[12px] text-text-secondary">
										<input type="checkbox" checked={draft.actions.includes(action.name)} onchange={(event) => toggleAction(action.name, event.currentTarget.checked)} class="mt-0.5 shrink-0" />
										<span class="min-w-0 flex-1">
											<span class="flex items-center gap-1.5">
												<span class="min-w-0 break-words text-text-primary" title={action.name}>{actionLabel(action.name, locale)}</span>
												<span class="tag shrink-0 whitespace-nowrap">{action.effect === "write" ? m.space_channel_action_write({}, { locale }) : m.space_channel_action_read({}, { locale })}</span>
											</span>
										</span>
									</label>
								</li>
							{/each}
						</ul>
					</fieldset>
				{/if}
			{:else}
				<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[12px] leading-5">
					<dt class="text-text-tertiary">{mailboxes ? m.connections_mailboxes({}, { locale }) : repositories ? m.connections_repos({}, { locale }) : m.space_channel_chats({}, { locale })}</dt>
					<dd class="min-w-0 break-words text-text-primary">
						{#if channel.scope}<span class="font-mono">{channel.scope.join(", ")}</span>{:else}{scopeSummary(null, locale, repositories)}{/if}
					</dd>
					{#if actions.length > 0 || channel.actions.length > 0}
						<dt class="text-text-tertiary">{m.space_channel_actions({}, { locale })}</dt>
						<dd class="min-w-0 break-words text-text-primary">
							{#if channel.actions.length > 0}{channel.actions.map((action) => actionLabel(action, locale)).join(", ")}{:else}{m.space_channel_actions_none({}, { locale })}{/if}
						</dd>
					{/if}
				</dl>
				{#if canManage}
					<p class="text-[12px] leading-5 text-text-tertiary">{m.space_channel_owner_only({}, { locale })}</p>
				{/if}
			{/if}

			{#if failure}<p class="text-[12px] leading-5 break-words text-error-soft" role="alert">{failure}</p>{/if}

			{#if canManage}
				<div class="flex flex-wrap items-center justify-between gap-2">
					<button type="button" class="-ml-2 inline-flex h-10 items-center gap-1.5 rounded-[5px] px-2 text-[12px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 disabled:opacity-50 sm:h-8" disabled={unbinding || saving} onclick={unbind}>
						{#if unbinding}<Spinner class="text-[12px]" />{/if}
						{m.space_unbind({}, { locale })}
					</button>
					<div class="flex items-center gap-3">
						<span class="text-[12px] text-text-tertiary" role="status">{saved ? m.space_channel_saved({}, { locale }) : ""}</span>
						<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={saving || !dirty}>
							{#if saving}<Spinner class="text-[12px]" />{/if}
							{m.space_save({}, { locale })}
						</button>
					</div>
				</div>
			{/if}
		</form>
	{/if}
</li>
