<script lang="ts">
import type { Connection, ConnectionActivity } from "@neta-art/cohub";
import { MessagesSquare } from "lucide-svelte";
import {
	channelHealthClass,
	channelHealthLabel,
	channelReasonText,
} from "#lib/channel-health.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { buildSpaceSessionRoute } from "#lib/space-routes.ts";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";

const { connection, locale }: { connection: Connection; locale: Locale } =
	$props();

const cache = new Map<string, ConnectionActivity>();
let activity = $state.raw<ConnectionActivity | null>(null);
let failed = $state(false);

const version = $derived(
	`${connection.id}:${connection.health?.state ?? ""}:${connection.health?.lastInboundAt ? 1 : 0}:${connection.channels.length}`,
);

$effect(() => {
	const id = connection.id;
	void version;
	activity = cache.get(id) ?? null;
	failed = false;
	let current = true;
	sdk.connections
		.activity(id)
		.then((next) => {
			cache.set(id, next);
			if (current) activity = next;
		})
		.catch(() => {
			if (current && !activity) failed = true;
		});
	return () => {
		current = false;
	};
});
</script>

{#if failed}
	<p class="text-[12px] text-text-tertiary">{m.connections_activity_failed({}, { locale })}</p>
{:else if !activity}
	<div class="space-y-2" aria-hidden="true">
		<div class="h-8 rounded-[6px] bg-bg-hover-strong"></div>
		<div class="h-8 rounded-[6px] bg-bg-hover-strong"></div>
	</div>
{:else if activity.sessions.length === 0 && activity.events.length === 0}
	<p class="text-[12px] text-text-tertiary">{m.connections_activity_empty({}, { locale })}</p>
{:else}
	<div class="flex flex-col gap-5">
		{#if activity.sessions.length > 0}
			<ul class="flex flex-col">
				{#each activity.sessions as session (session.id)}
					<li>
						<a href={buildSpaceSessionRoute(session.spaceId, session.id)} class="-mx-2 flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 transition-colors hover:bg-bg-hover">
							<MessagesSquare class="h-3.5 w-3.5 shrink-0 text-text-tertiary" />
							<span class="min-w-0 flex-1 truncate text-[13px] text-text-primary">{session.title || m.connections_session_untitled({}, { locale })}</span>
							<span class="max-w-[35%] shrink-0 truncate text-[12px] text-text-tertiary">{session.spaceName}</span>
							<span class="w-20 shrink-0 text-right text-[12px] tabular-nums text-text-placeholder">{formatCompactAbsoluteTime(session.lastMessageAt)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
		{#if activity.events.length > 0}
			<ol class="flex flex-col gap-2 border-l border-border-subtle pl-3" aria-label={m.connections_activity_history({}, { locale })}>
				{#each activity.events as event (event.at + event.state)}
					<li class="flex items-baseline gap-2 text-[12px]">
						<span class={`inline-flex shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ring-1 ${channelHealthClass(event.state)}`}>
							{channelHealthLabel({ state: event.state, updatedAt: event.at }, { bound: true }, locale)}
						</span>
						<span class="min-w-0 flex-1 truncate text-text-secondary" title={event.message ?? undefined}>{channelReasonText(event.reasonCode, locale) ?? ""}</span>
						<span class="shrink-0 tabular-nums text-text-placeholder">{formatCompactAbsoluteTime(event.at)}</span>
					</li>
				{/each}
			</ol>
		{/if}
	</div>
{/if}
