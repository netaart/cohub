<script lang="ts">
import type { Connection } from "@neta-art/cohub";
import { RefreshCw, Unplug } from "lucide-svelte";
import type { Snippet } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";
import ConnectorMark from "./ConnectorMark.svelte";
import { connectionName } from "./connector-copy.ts";

const {
	connection,
	locale,
	busy,
	formId,
	onReconnect,
	onDisconnect,
	children,
}: {
	connection: Connection;
	locale: Locale;
	busy: "reconnect" | "disconnect" | null;
	formId?: string;
	onReconnect: () => void;
	onDisconnect: () => void;
	children?: Snippet;
} = $props();

const active = $derived(connection.status === "active");
const name = $derived(connectionName(connection, locale));
const detail = $derived(connection.settings.appId);
</script>

<li class="py-4">
	<div class="flex items-start gap-3">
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
			<p class="mt-0.5 truncate text-[12px] text-text-tertiary">
				{name} · {#if detail}<span class="font-mono">{detail}</span>{" · "}{/if}{connection.lastUsedAt
					? m.connections_last_used({ time: formatCompactAbsoluteTime(connection.lastUsedAt) }, { locale })
					: m.connections_never_used({}, { locale })}
			</p>
			{#if connection.scopes.length}
				<p class="mt-1 truncate font-mono text-[11px] text-text-placeholder" title={connection.scopes.join(" ")}>{connection.scopes.join(" · ")}</p>
			{/if}
			{#if !active}
				<p class="mt-1 text-[11px] leading-4 text-error-soft">{m.connections_reauth_hint({ connector: name }, { locale })}</p>
			{/if}
		</div>
		<div class="flex shrink-0 items-center gap-1">
			{#if !active}
				<button
					type="button"
					class="secondary-key h-10 px-3 text-[12px] sm:h-8"
					disabled={busy !== null}
					aria-expanded={formId ? true : undefined}
					aria-controls={formId}
					onclick={onReconnect}
				>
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
	</div>
	{@render children?.()}
</li>
