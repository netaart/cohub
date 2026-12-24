<script lang="ts">
import { MoreHorizontal } from "lucide-svelte";
import type { Snippet } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import {
	type ContextMenuContent,
	contextMenu,
} from "#lib/context-menu/context-menu.svelte.ts";
import { contextMenuTrigger } from "#lib/context-menu/trigger.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	menu,
	locale,
	busy = false,
	action,
	children,
}: {
	/** Opens on right click and long press, and from the ⋯ button unless `action` takes its place. */
	menu: () => ContextMenuContent;
	locale: Locale;
	busy?: boolean;
	action?: Snippet;
	children: Snippet;
} = $props();
</script>

<div
	class="-mx-2 flex min-w-0 items-center gap-1 rounded-[6px] pr-1 pl-2 transition-colors hover:bg-bg-hover has-[:focus-visible]:bg-bg-hover"
	{@attach contextMenuTrigger(() => menu())}
>
	{@render children()}
	{#if action}
		{@render action()}
	{:else}
		<button
			type="button"
			class="tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px]"
			aria-label={m.inline_more_actions({}, { locale })}
			title={m.inline_more_actions({}, { locale })}
			aria-haspopup="menu"
			aria-expanded="false"
			disabled={busy}
			onclick={(event) => contextMenu.toggle({ target: event.currentTarget, source: menu })}
		>
			{#if busy}<Spinner class="text-[12px]" />{:else}<MoreHorizontal class="h-4 w-4" aria-hidden="true" />{/if}
		</button>
	{/if}
</div>
