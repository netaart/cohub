<script lang="ts">
import {
	type Connection,
	type Connector,
	connectionTitle,
	isChannelConnectorId,
	type SpaceChannelInput,
} from "@neta-art/cohub";
import { ArrowLeft, Plus } from "lucide-svelte";
import { tick, untrack } from "svelte";
import ChannelModelPicker from "#lib/components/ChannelModelPicker.svelte";
import Dialog from "#lib/components/Dialog.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import ConnectionAvatar from "#lib/features/connections/ConnectionAvatar.svelte";
import ConnectorCatalog from "#lib/features/connections/ConnectorCatalog.svelte";
import ConnectPanel from "#lib/features/connections/ConnectPanel.svelte";
import { ConnectFlow } from "#lib/features/connections/connect-flow.svelte.ts";
import {
	CONNECTIONS_HREF,
	connectionHref,
} from "#lib/features/connections/connection-status.ts";
import { connectionCaption } from "#lib/features/connections/connector-copy.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ChatScopePicker from "./ChatScopePicker.svelte";
import {
	channelProblemText,
	requireMentionText,
} from "./space-channel-copy.ts";
import {
	type ChannelModel,
	type ChannelOffer,
	channelProblem,
	mentionKey,
	readScope,
	type ScopeDraft,
	type ScopeProblem,
	scopeDraft,
} from "./space-channels.ts";

const {
	open,
	spaceId,
	offers,
	connectors,
	redirectUri,
	locale,
	onClose,
	onBind,
}: {
	open: boolean;
	spaceId: string;
	offers: ChannelOffer[];
	connectors: Connector[];
	redirectUri: string;
	locale: Locale;
	onClose: () => void;
	onBind: (connectionId: string, input: SpaceChannelInput) => Promise<unknown>;
} = $props();

type Step = "bot" | "connect" | "setup";

let step = $state<Step>("bot");
let selectedId = $state<string | null>(null);
let created = $state.raw<Connection | null>(null);
let scope = $state<ScopeDraft>(scopeDraft(null));
let model = $state<ChannelModel | null>(null);
let requireMention = $state(true);
let adding = $state(false);
let failure = $state("");
let scopeProblem = $state<ScopeProblem | null>(null);
let picker = $state<ReturnType<typeof ChatScopePicker> | null>(null);

const flow = new ConnectFlow({
	locale: () => locale,
	returnTo: (connection) =>
		`${window.location.origin}${connection ? connectionHref(connection.id) : CONNECTIONS_HREF}`,
	onConnected: (connection) => {
		created = connection;
		choose(connection.id);
	},
});

const selected = $derived(
	offers.find((offer) => offer.connection.id === selectedId)?.connection ??
		(created?.id === selectedId ? created : null),
);
const mentionOf = (connection: Connection | null) =>
	connection && isChannelConnectorId(connection.connector)
		? mentionKey(connection.connector)
		: null;
const mention = $derived(mentionOf(selected));
const repositories = $derived(selected?.connector === "github");
const mailboxes = $derived(selected?.connector === "feishu");

$effect(() => {
	if (!open) return;
	untrack(() => {
		step = offers.length > 0 ? "bot" : "connect";
		selectedId = null;
		created = null;
		reset();
	});
});

function reset() {
	scope = scopeDraft(null);
	model = null;
	requireMention = true;
	failure = "";
	scopeProblem = null;
}

function choose(connectionId: string) {
	selectedId = connectionId;
	reset();
	if (repositories || mailboxes) scope.every = false;
	step = "setup";
}

function close() {
	flow.cancel();
	onClose();
}

async function add() {
	if (!selected || adding) return;
	failure = "";
	scopeProblem = null;
	const parsed = readScope(scope);
	if (!parsed.ok) {
		scopeProblem = parsed.problem;
		picker?.focusChats();
		return;
	}
	const key = mentionOf(selected);
	const config = {
		...(model ? { model } : {}),
		...(key ? { inbound: { [key]: requireMention } } : {}),
	};
	adding = true;
	try {
		await onBind(selected.id, {
			scope: parsed.scope,
			...(Object.keys(config).length > 0 ? { config } : {}),
		});
		close();
	} catch (caught) {
		const problem = channelProblem(caught);
		failure = channelProblemText(
			problem,
			m.space_failed_channel_bind({}, { locale }),
			locale,
		);
		if (problem.kind === "every_chat_taken") {
			scope.every = false;
			await tick();
			picker?.focusChats();
		}
	} finally {
		adding = false;
	}
}
</script>

<Dialog {open} onClose={close} title={m.space_channel_add({}, { locale })} maxWidth="540px" maxHeight="85vh">
	<div class="p-4">
		{#if step === "bot"}
			<p class="mb-3 text-[12px] leading-5 text-text-tertiary">{m.space_channel_pick_bot({}, { locale })}</p>
			<ul class="flex flex-col gap-1">
				{#each offers as offer (offer.connection.id)}
					{@const connection = offer.connection}
					<li>
						{#if offer.ready}
							<button type="button" class="flex w-full items-center gap-3 rounded-[6px] px-2 py-2 text-left transition-colors hover:bg-bg-hover" onclick={() => choose(connection.id)}>
								<ConnectionAvatar connector={connection.connector} name={connectionTitle(connection)} avatarUrl={connection.avatarUrl} seed={connection.id} size="md" ring="ring-bg-elevated" />
								<span class="min-w-0 flex-1">
									<span class="block truncate text-[13px] font-medium text-text-primary">{connectionTitle(connection)}</span>
									<span class="block truncate text-[12px] text-text-tertiary">{connectionCaption(connection, locale)}</span>
								</span>
							</button>
						{:else}
							<div class="flex items-center gap-3 px-2 py-2 opacity-70">
								<ConnectionAvatar connector={connection.connector} name={connectionTitle(connection)} avatarUrl={connection.avatarUrl} seed={connection.id} size="md" ring="ring-bg-elevated" />
								<span class="min-w-0 flex-1 truncate text-[13px] text-text-secondary">{connectionTitle(connection)}</span>
								<a href={connectionHref(connection.id)} class="shrink-0 text-[12px] text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.connections_status_needs_reauth({}, { locale })}</a>
							</div>
						{/if}
					</li>
				{/each}
				<li>
					<button type="button" class="flex w-full items-center gap-3 rounded-[6px] px-2 py-2 text-left text-[13px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary" onclick={() => (step = "connect")}>
						<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dashed border-border-primary"><Plus class="h-3.5 w-3.5" /></span>
						{m.connections_add({}, { locale })}
					</button>
				</li>
			</ul>
		{:else if step === "connect"}
			{#if offers.length > 0 || flow.step}
				<button type="button" class="-ml-1 mb-3 inline-flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-tertiary hover:bg-bg-hover hover:text-text-secondary" onclick={() => (flow.step ? flow.cancel() : (step = "bot"))}>
					<ArrowLeft class="h-3.5 w-3.5" />{m.connections_back({}, { locale })}
				</button>
			{/if}
			{#if flow.step}
				<ConnectPanel {flow} {connectors} {redirectUri} {locale} />
			{:else}
				<p class="mb-3 text-[12px] leading-5 text-text-tertiary">{m.space_channel_new_bot_hint({}, { locale })}</p>
				<ConnectorCatalog connectors={connectors.filter((item) => item.channel)} {locale} pending={null} onPick={(connector) => void flow.start(connector)} />
				{#if flow.error}<p class="mt-3 text-[12px] leading-5 text-error-soft" role="alert">{flow.error}</p>{/if}
			{/if}
		{:else if selected}
			<div class="flex flex-col gap-5">
				<div class="flex items-center gap-3">
					<ConnectionAvatar connector={selected.connector} name={connectionTitle(selected)} avatarUrl={selected.avatarUrl} seed={selected.id} size="md" ring="ring-bg-elevated" />
					<span class="min-w-0 flex-1">
						<span class="block truncate text-[13px] font-medium text-text-primary">{connectionTitle(selected)}</span>
						<span class="block truncate text-[12px] text-text-tertiary">{connectionCaption(selected, locale)}</span>
					</span>
					{#if offers.length > 1 || created}
						<button type="button" class="h-8 shrink-0 rounded-[5px] px-2 text-[12px] text-text-tertiary hover:bg-bg-hover hover:text-text-secondary" onclick={() => (step = "bot")}>{m.space_channel_change_bot({}, { locale })}</button>
					{/if}
				</div>
				<ChatScopePicker {repositories} {mailboxes} bind:this={picker} id="channel-add" connectionId={selected.id} {spaceId} bind:scope problem={scopeProblem} disabled={adding} {locale} />
				{#if mailboxes}
					<p class="text-[12px] leading-5 text-text-secondary">{m.connections_mail_events({}, { locale })}</p>
				{:else if repositories}
					<p class="text-[12px] leading-5 text-text-secondary">{m.connections_github_events({}, { locale })}</p>
				{:else}
					<div role="group" aria-labelledby="channel-add-model">
						<div id="channel-add-model" class="text-[13px] text-text-primary">{m.space_channel_model({}, { locale })}</div>
						<div class="mt-2"><ChannelModelPicker {model} disabled={adding} saving={false} onSelect={(next) => (model = next)} /></div>
					</div>
				{/if}
				{#if mention}
					<label class="flex min-h-6 items-center gap-2 text-[13px] text-text-primary">
						<input type="checkbox" bind:checked={requireMention} disabled={adding} class="shrink-0" />
						{#if selected && isChannelConnectorId(selected.connector)}{requireMentionText(selected.connector, locale)}{/if}
					</label>
				{/if}
				{#if failure}<p class="text-[12px] leading-5 break-words text-error-soft" role="alert">{failure}</p>{/if}
			</div>
		{/if}
	</div>
	{#snippet footer()}
		{#if step === "setup" && selected}
			<div class="flex justify-end gap-2 border-t border-border-subtle px-4 py-3">
				<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={adding} onclick={close}>{m.common_cancel({}, { locale })}</button>
				<button type="button" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={adding} onclick={() => void add()}>
					{#if adding}<Spinner class="text-[12px]" />{/if}{m.space_channel_add_confirm({}, { locale })}
				</button>
			</div>
		{/if}
	{/snippet}
</Dialog>
