<script lang="ts">
import type { SpaceChannel, SpaceChannelInput } from "@neta-art/cohub";
import { untrack } from "svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import SpaceChannelsPanel from "./SpaceChannelsPanel.svelte";
import { channelProblem } from "./space-channels.ts";

const HEALTH_REFRESH_MS = 15_000;

const {
	spaceId,
	initial,
	canManage,
}: {
	spaceId: string;
	initial: SpaceChannel[];
	canManage: boolean;
} = $props();

const locale = $derived(getLocale());
const owned = $derived(account.connections.data);
const connections = $derived(
	owned?.connections ?? (account.connections.error ? [] : null),
);

let channels = $state.raw<SpaceChannel[]>(untrack(() => initial));
let changes = 0;

async function refresh(id: string) {
	const before = changes;
	const next = await sdk.space(id).channels.list();
	if (id === spaceId && before === changes) channels = next;
}

function change(id: string, next: (current: SpaceChannel[]) => SpaceChannel[]) {
	if (id !== spaceId) return;
	changes += 1;
	channels = next(channels);
}

$effect(() => {
	const id = spaceId;
	const timer = setInterval(() => {
		void refresh(id).catch(() => undefined);
	}, HEALTH_REFRESH_MS);
	return () => clearInterval(timer);
});

$effect(() => {
	if (canManage) void account.connections.load();
});

async function bind(connectionId: string, input: SpaceChannelInput) {
	const id = spaceId;
	try {
		const channel = await sdk.space(id).channels.bind(connectionId, input);
		change(id, (current) => [...current, channel]);
	} catch (caught) {
		if (channelProblem(caught).kind !== "already_bound") throw caught;
		void refresh(id).catch(() => undefined);
	}
}

async function update(connectionId: string, input: SpaceChannelInput) {
	const id = spaceId;
	try {
		const channel = await sdk.space(id).channels.update(connectionId, input);
		change(id, (current) =>
			current.map((item) => (item.id === channel.id ? channel : item)),
		);
		return channel;
	} catch (caught) {
		if (channelProblem(caught).kind === "gone") {
			void refresh(id).catch(() => undefined);
		}
		throw caught;
	}
}

async function unbind(connectionId: string) {
	const id = spaceId;
	try {
		await sdk.space(id).channels.unbind(connectionId);
	} catch (caught) {
		if (channelProblem(caught).kind !== "gone") throw caught;
	}
	change(id, (current) =>
		current.filter((item) => item.connectionId !== connectionId),
	);
}
</script>

<SpaceChannelsPanel
	{locale}
	{channels}
	{connections}
	connectors={owned?.connectors ?? []}
	viewerId={authStore.userUuid}
	{canManage}
	onBind={bind}
	onUpdate={update}
	onUnbind={unbind}
/>
