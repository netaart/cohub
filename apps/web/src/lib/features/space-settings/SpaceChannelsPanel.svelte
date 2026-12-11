<script lang="ts">
import type {
	Connection,
	Connector,
	SpaceChannel,
	SpaceChannelInput,
} from "@neta-art/cohub";
import { Plus } from "lucide-svelte";
import { tick } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { connectionName } from "#lib/features/connections/connector-copy.ts";
import SettingsHeading from "#lib/features/space-settings/SettingsHeading.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import ChannelScopeField from "./ChannelScopeField.svelte";
import SpaceChannelRow from "./SpaceChannelRow.svelte";
import { CONNECTIONS_HREF, channelProblemText } from "./space-channel-copy.ts";
import {
	channelOffers,
	channelProblem,
	readScope,
	type ScopeDraft,
	type ScopeProblem,
	scopeDraft,
} from "./space-channels.ts";

const {
	locale,
	channels,
	connections,
	connectors,
	viewerId,
	canManage,
	onBind,
	onUpdate,
	onUnbind,
}: {
	locale: Locale;
	channels: SpaceChannel[];
	/** The viewer's own connections; null until they are known. */
	connections: Connection[] | null;
	connectors: Connector[];
	viewerId: string | null;
	canManage: boolean;
	onBind: (connectionId: string, input: SpaceChannelInput) => Promise<unknown>;
	onUpdate: (
		connectionId: string,
		input: SpaceChannelInput,
	) => Promise<SpaceChannel>;
	onUnbind: (connectionId: string) => Promise<void>;
} = $props();

let selected = $state("");
let scope = $state<ScopeDraft>(scopeDraft(null));
let scopeProblem = $state<ScopeProblem | null>(null);
let scopeField = $state<ReturnType<typeof ChannelScopeField> | null>(null);
let adding = $state(false);
let failure = $state("");

const offers = $derived(channelOffers(connections ?? [], channels));
const ready = $derived(offers.some((offer) => offer.ready));
const stale = $derived(offers.filter((offer) => !offer.ready));

function choose(connectionId: string) {
	selected = connectionId;
	scope = scopeDraft(null);
	touched();
}

function touched() {
	failure = "";
	scopeProblem = null;
}

async function add(event: SubmitEvent) {
	event.preventDefault();
	if (!selected || adding) return;
	touched();
	const parsed = readScope(scope);
	if (!parsed.ok) {
		scopeProblem = parsed.problem;
		scopeField?.focusChats();
		return;
	}
	adding = true;
	let needsChats = false;
	try {
		await onBind(selected, { scope: parsed.scope });
		choose("");
	} catch (caught) {
		const problem = channelProblem(caught);
		failure = channelProblemText(
			problem,
			m.space_failed_channel_bind({}, { locale }),
			locale,
		);
		needsChats = problem.kind === "every_chat_taken" && scope.every;
	} finally {
		adding = false;
	}
	if (!needsChats) return;
	scope.every = false;
	await tick();
	scopeField?.focusChats();
}
</script>

<SettingsHeading title={m.space_section_channels({}, { locale })} description={m.space_channels_desc({}, { locale })} />

<div class="py-6">
	<div class="overflow-hidden rounded-md border border-border-subtle">
		{#if channels.length > 0}
			<ul class="divide-y divide-border-subtle">
				{#each channels as channel (channel.id)}
					<SpaceChannelRow
						{channel}
						connector={connectors.find((item) => item.id === channel.connection.connector)}
						owner={viewerId !== null && channel.connection.userId === viewerId}
						{canManage}
						{locale}
						onSave={(input) => onUpdate(channel.connectionId, input)}
						onUnbind={() => onUnbind(channel.connectionId)}
					/>
				{/each}
			</ul>
		{:else}
			<p class="px-3 py-4 text-center text-[12px] text-text-tertiary">{m.space_no_channels({}, { locale })}</p>
		{/if}

		{#if canManage && connections}
			<div class="border-t border-border-subtle bg-bg-header-alt px-3 py-2.5">
				{#if ready}
					<form class="flex flex-col gap-x-2 gap-y-3 sm:flex-row sm:flex-wrap sm:items-center" oninput={touched} onsubmit={add}>
						<select
							value={selected}
							onchange={(event) => choose(event.currentTarget.value)}
							disabled={adding}
							aria-label={m.space_channel_to_bind({}, { locale })}
							class="h-10 w-full min-w-0 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 text-[12px] text-text-primary focus:border-brand/40 focus:outline-none disabled:opacity-60 sm:h-8 sm:w-auto sm:flex-1"
						>
							<option value="">{m.space_select_channel({}, { locale })}</option>
							{#each offers as offer (offer.connection.id)}
								{#if offer.ready}<option value={offer.connection.id}>{offer.connection.label} · {connectionName(offer.connection, locale)}</option>{/if}
							{/each}
						</select>
						{#if selected}
							<div class="sm:basis-full">
								<ChannelScopeField bind:this={scopeField} id="channel-add" bind:scope problem={scopeProblem} disabled={adding} {locale} />
							</div>
						{/if}
						<button type="submit" class="secondary-key h-10 shrink-0 px-3 text-[12px] sm:ml-auto sm:h-8" disabled={!selected || adding}>
							{#if adding}<Spinner class="text-[12px]" />{:else}<Plus class="h-3.5 w-3.5" />{/if}
							{m.space_channel_add({}, { locale })}
						</button>
					</form>
				{:else}
					<a href={CONNECTIONS_HREF} class="inline-flex min-h-8 items-center text-[12px] text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.space_channel_connect({}, { locale })}</a>
				{/if}
				{#if failure}<p class="mt-2 text-[12px] leading-5 break-words text-error-soft" role="alert">{failure}</p>{/if}
				{#if stale.length > 0}
					<p class="mt-2 text-[12px] leading-5 text-text-tertiary">
						{stale.map((offer) => offer.connection.label).join(", ")} · {m.connections_status_needs_reauth({}, { locale })}
						{#if ready}<a href={CONNECTIONS_HREF} class="ml-1 text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.library_connections({}, { locale })}</a>{/if}
					</p>
				{/if}
			</div>
		{/if}
	</div>
</div>
