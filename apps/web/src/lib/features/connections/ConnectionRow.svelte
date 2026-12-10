<script lang="ts">
import type { Connection, Connector } from "@neta-art/cohub";
import { RefreshCw, Unplug } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";
import ConnectorMark from "./ConnectorMark.svelte";

const {
	connection,
	connector,
	locale,
	busy,
	onReconnect,
	onDisconnect,
}: {
	connection: Connection;
	connector: Connector | undefined;
	locale: Locale;
	busy: "reconnect" | "disconnect" | null;
	onReconnect: () => void;
	onDisconnect: () => void;
} = $props();

const active = $derived(connection.status === "active");
const name = $derived(connector?.name ?? connection.connector);
</script>

<li class="flex items-start gap-3 py-4">
	<span class="relative mt-0.5 shrink-0">
		<UserAvatar name={connection.label} avatarUrl={connection.avatarUrl} seed={connection.accountId} size="md" />
		<ConnectorMark connector={connection.connector} class="absolute -right-1 -bottom-1 h-4 w-4 rounded-[5px] ring-2 ring-bg-primary" />
	</span>
	<div class="min-w-0 flex-1">
		<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
			<span class="truncate text-[13px] font-medium text-text-primary">{connection.label}</span>
			<span class="tag" data-tone={active ? "success" : "warning"}>
				{active ? m.connections_status_active({}, { locale }) : m.connections_status_needs_reauth({}, { locale })}
			</span>
		</div>
		<p class="mt-0.5 text-[12px] text-text-tertiary">
			{name} · {connection.lastUsedAt
				? m.connections_last_used({ time: formatCompactAbsoluteTime(connection.lastUsedAt) }, { locale })
				: m.connections_never_used({}, { locale })}
		</p>
		<p class="mt-1 truncate font-mono text-[11px] text-text-placeholder" title={connection.scopes.join(" ")}>{connection.scopes.join(" · ")}</p>
		{#if !active}
			<p class="mt-1 text-[11px] leading-4 text-error-soft">{m.connections_reauth_hint({ connector: name }, { locale })}</p>
		{/if}
	</div>
	<div class="flex shrink-0 items-center gap-1">
		{#if !active}
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={busy !== null} onclick={onReconnect}>
				{#if busy === "reconnect"}<Spinner class="text-[12px]" />{:else}<RefreshCw class="h-3.5 w-3.5" />{/if}
				{m.connections_reconnect({}, { locale })}
			</button>
		{/if}
		<button
			type="button"
			class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
			disabled={busy !== null}
			aria-label={m.connections_disconnect({ account: connection.label }, { locale })}
			title={m.connections_disconnect({ account: connection.label }, { locale })}
			onclick={onDisconnect}
		>
			{#if busy === "disconnect"}<Spinner class="text-[14px]" />{:else}<Unplug class="h-4 w-4" />{/if}
		</button>
	</div>
</li>
