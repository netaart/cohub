<script lang="ts">
import { MoreHorizontal } from "lucide-svelte";
import type { Snippet } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { contextMenu } from "#lib/context-menu/context-menu.svelte.ts";
import type { MenuEntries } from "#lib/context-menu/menu.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import OsIcon from "./OsIcon.svelte";

const {
	machine,
	locale,
	menu,
	busy = false,
	note,
	details,
	actions,
}: {
	machine: { name: string; os: string; online: boolean };
	locale: Locale;
	menu: MenuEntries;
	busy?: boolean;
	/** Quiet text after the status. */
	note?: string | null;
	/** What else is known of the machine, on hover. */
	details: string;
	actions: Snippet;
} = $props();
</script>

<header class="flex min-h-10 items-center gap-2 sm:min-h-8">
	<div class="flex min-w-0 flex-1 items-center gap-2.5" title={details}>
		<OsIcon os={machine.os} class="h-5 w-5 shrink-0 text-text-secondary" />
		<h1 class="truncate text-[18px] leading-6 font-semibold tracking-tight text-text-primary">{machine.name}</h1>
		<span class="h-1.5 w-1.5 shrink-0 rounded-full {machine.online ? 'bg-success' : 'bg-text-placeholder'}" role="img" aria-label={machine.online ? m.machines_online({}, { locale }) : m.machines_offline({}, { locale })}></span>
		{#if note}<span class="min-w-0 shrink-[2] truncate text-[12px] text-text-tertiary">{note}</span>{/if}
	</div>
	{@render actions()}
	<button
		type="button"
		class="tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px]"
		aria-label={m.inline_more_actions({}, { locale })}
		title={m.inline_more_actions({}, { locale })}
		aria-haspopup="menu"
		aria-expanded="false"
		disabled={busy}
		onclick={(event) => contextMenu.toggle({ target: event.currentTarget, source: () => ({ title: machine.name, items: menu }) })}
	>
		{#if busy}<Spinner class="text-[12px]" />{:else}<MoreHorizontal class="h-4 w-4" aria-hidden="true" />{/if}
	</button>
</header>
