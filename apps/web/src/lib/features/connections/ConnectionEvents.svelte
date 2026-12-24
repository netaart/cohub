<script lang="ts">
import type {
	Connection,
	ConnectionActivity,
	ConnectorEvent,
} from "@neta-art/cohub";
import { ExternalLink } from "lucide-svelte";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { formatFullAbsoluteTime } from "#lib/time-format.ts";
import { brandName, eventLabel } from "./connector-copy.ts";
import { feishuConsole } from "./connector-guide.ts";

const {
	connection,
	events,
	activity,
	locale,
}: {
	connection: Connection;
	events: ConnectorEvent[];
	activity: ConnectionActivity | null;
	locale: Locale;
} = $props();

const received = $derived(
	new Map(activity?.received.map((item) => [item.type, item.at]) ?? []),
);
const eventConsole = $derived(
	connection.connector === "feishu_bot"
		? feishuConsole(connection.settings).events
		: null,
);
const silent = $derived(
	!activity || events.some((event) => !received.has(event.type)),
);
</script>

<ul class="grid gap-x-8 sm:grid-cols-2">
	{#each events as event (event.type)}
		{@const at = received.get(event.type)}
		<li class="flex min-h-7 items-center gap-3 text-[12px]">
			<span class="min-w-0 flex-1 truncate text-[13px] text-text-primary">{eventLabel(event.type, locale)}</span>
			{#if at}
				<time datetime={at} title={formatFullAbsoluteTime(at)} class="shrink-0 tabular-nums text-text-tertiary">{formatTimeAgo(at, locale)}</time>
			{:else if activity}
				<span class="shrink-0 text-text-placeholder">{m.connections_events_not_received({}, { locale })}</span>
			{/if}
		</li>
	{/each}
</ul>
{#if eventConsole && silent}
	<p class="mt-2 text-[12px] leading-[18px] text-text-tertiary">
		{m.connections_events_feishu_hint({ brand: brandName(connection.settings.brand ?? "feishu", locale) }, { locale })}
		<a href={eventConsole} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-0.5 text-brand hover:underline">{m.connections_open_console({}, { locale })}<ExternalLink class="h-3 w-3" /></a>
	</p>
{/if}
