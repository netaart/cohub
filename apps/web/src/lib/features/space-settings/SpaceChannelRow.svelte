<script lang="ts">
import type {
	Connector,
	SpaceChannel,
	SpaceChannelInput,
} from "@neta-art/cohub";
import { ChevronDown } from "lucide-svelte";
import { tick } from "svelte";
import {
	channelHealthClass,
	channelHealthDetail,
	channelHealthLabel,
	channelHealthMessage,
} from "#lib/channel-health.ts";
import ChannelModelPicker from "#lib/components/ChannelModelPicker.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import ConnectorMark from "#lib/features/connections/ConnectorMark.svelte";
import { connectorName } from "#lib/features/connections/connector-copy.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ChannelScopeField from "./ChannelScopeField.svelte";
import {
	CONNECTIONS_HREF,
	channelProblemText,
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
	connector,
	owner,
	canManage,
	locale,
	onSave,
	onUnbind,
}: {
	channel: SpaceChannel;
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
let scopeField = $state<ReturnType<typeof ChannelScopeField> | null>(null);

const panelId = $derived(`channel-${channel.id}`);
const active = $derived(channel.connection.status === "active");
const name = $derived(connectorName(channel.connection.connector, locale));
const mention = $derived(mentionKey(channel.connection.connector));
const actions = $derived(connector?.actions ?? []);
const ownerEditable = $derived(canManage && owner);
const pending = $derived(
	opened && draft ? channelPatch(opened, draft, ownerEditable) : null,
);
const dirty = $derived(pending ? !pending.ok || pending.patch !== null : false);
const healthMessage = $derived(channelHealthMessage(channel.health));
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
	const question = m.space_channel_unbind_confirm(
		{ name: channel.connection.label },
		{ locale },
	);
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
		<ConnectorMark connector={channel.connection.connector} class="h-8 w-8" />
		<span class="min-w-0 flex-1">
			<span class="block truncate text-[13px] font-medium text-text-primary">{channel.connection.label}</span>
			<span class="block truncate text-[12px] text-text-tertiary">{name} · {scopeSummary(channel.scope, locale)}</span>
		</span>
		{#if active}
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
			<a href={CONNECTIONS_HREF} class="text-text-primary underline underline-offset-2 hover:text-brand">{m.library_connections({}, { locale })}</a>
		</p>
	{:else if healthMessage}
		<p class="px-3 pb-2.5 text-[12px] leading-4 break-words text-error-soft sm:pl-14" title={healthDetail ?? undefined}>
			{healthMessage}{#if healthDetail}{" "}<span class="text-text-tertiary">· {healthDetail}</span>{/if}
		</p>
	{/if}

	{#if open && draft}
		<form id={panelId} class="space-y-4 border-t border-border-subtle bg-bg-code px-3 py-4 sm:pl-14" aria-label={channel.connection.label} oninput={touched} onsubmit={save}>
			<div role="group" aria-labelledby="{panelId}-model">
				<div id="{panelId}-model" class="text-[13px] text-text-primary">{m.space_channel_model({}, { locale })}</div>
				<div class="mt-2">
					<ChannelModelPicker model={draft.model} disabled={!canManage} {saving} onSelect={setModel} />
				</div>
			</div>

			{#if mention}
				<label class="flex min-h-6 items-center gap-2 text-[13px] text-text-primary">
					<input type="checkbox" bind:checked={draft.requireMention} disabled={!canManage || saving} class="shrink-0 disabled:opacity-50" />
					<span class="min-w-0">{mention === "requireMentionInGuild" ? m.space_require_discord_mention({}, { locale }) : m.space_require_feishu_mention({}, { locale })}</span>
				</label>
			{/if}

			{#if ownerEditable}
				<ChannelScopeField bind:this={scopeField} id={panelId} bind:scope={draft.scope} problem={scopeProblem} disabled={saving} {locale} />
				{#if actions.length > 0}
					<fieldset disabled={saving} class="min-w-0">
						<legend class="text-[13px] text-text-primary">{m.space_channel_actions({}, { locale })}</legend>
						<ul class="mt-2 space-y-2">
							{#each actions as action (action.name)}
								<li>
									<label class="flex min-h-6 items-center gap-2 text-[12px] text-text-secondary" title={action.description}>
										<input type="checkbox" checked={draft.actions.includes(action.name)} onchange={(event) => toggleAction(action.name, event.currentTarget.checked)} class="shrink-0" />
										<span class="min-w-0 truncate font-mono text-text-primary">{action.name}</span>
										<span class="tag shrink-0 whitespace-nowrap">{action.effect === "write" ? m.space_channel_action_write({}, { locale }) : m.space_channel_action_read({}, { locale })}</span>
									</label>
								</li>
							{/each}
						</ul>
					</fieldset>
				{/if}
			{:else}
				<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[12px] leading-5">
					<dt class="text-text-tertiary">{m.space_channel_chats({}, { locale })}</dt>
					<dd class="min-w-0 break-words text-text-primary">
						{#if channel.scope}<span class="font-mono">{channel.scope.join(", ")}</span>{:else}{m.space_channel_scope_every({}, { locale })}{/if}
					</dd>
					{#if actions.length > 0 || channel.actions.length > 0}
						<dt class="text-text-tertiary">{m.space_channel_actions({}, { locale })}</dt>
						<dd class="min-w-0 break-words text-text-primary">
							{#if channel.actions.length > 0}<span class="font-mono">{channel.actions.join(", ")}</span>{:else}{m.space_channel_actions_none({}, { locale })}{/if}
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
