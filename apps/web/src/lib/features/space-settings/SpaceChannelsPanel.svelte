<script lang="ts">
import type {
	Connection,
	Connector,
	SpaceChannel,
	SpaceChannelInput,
} from "@neta-art/cohub";
import { Plus } from "lucide-svelte";
import SettingsHeading from "#lib/features/space-settings/SettingsHeading.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import AddChannelDialog from "./AddChannelDialog.svelte";
import SpaceChannelRow from "./SpaceChannelRow.svelte";
import { channelOffers } from "./space-channels.ts";

const {
	locale,
	spaceId,
	channels,
	connections,
	connectors,
	redirectUri,
	viewerId,
	canManage,
	onBind,
	onUpdate,
	onUnbind,
}: {
	locale: Locale;
	spaceId: string;
	channels: SpaceChannel[];
	/** The viewer's own connections; null until they are known. */
	connections: Connection[] | null;
	connectors: Connector[];
	redirectUri: string;
	viewerId: string | null;
	canManage: boolean;
	onBind: (connectionId: string, input: SpaceChannelInput) => Promise<unknown>;
	onUpdate: (
		connectionId: string,
		input: SpaceChannelInput,
	) => Promise<SpaceChannel>;
	onUnbind: (connectionId: string) => Promise<void>;
} = $props();

let adding = $state(false);

const offers = $derived(channelOffers(connections ?? [], channels, true));
</script>

<SettingsHeading title={m.space_section_channels({}, { locale })} description={m.space_channels_desc({}, { locale })} />

<div class="py-6">
	<div class="overflow-hidden rounded-md border border-border-subtle">
		{#if channels.length > 0}
			<ul class="divide-y divide-border-subtle">
				{#each channels as channel (channel.id)}
					<SpaceChannelRow
						{channel}
						{spaceId}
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
			<p class="px-3 py-5 text-center text-[12px] leading-5 text-text-tertiary">{m.space_no_channels({}, { locale })}</p>
		{/if}

		{#if canManage}
			<div class="border-t border-border-subtle bg-bg-header-alt px-2 py-1.5">
				<button
					type="button"
					class="inline-flex h-10 items-center gap-1.5 rounded-[5px] px-2 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-50 sm:h-8"
					disabled={connections === null}
					onclick={() => (adding = true)}
				>
					<Plus class="h-3.5 w-3.5" />{m.space_channel_add({}, { locale })}
				</button>
			</div>
		{/if}
	</div>
</div>

{#if canManage}
	<AddChannelDialog
		open={adding}
		{spaceId}
		{offers}
		{connectors}
		{redirectUri}
		{locale}
		onClose={() => (adding = false)}
		{onBind}
	/>
{/if}
