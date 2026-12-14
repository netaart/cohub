<script lang="ts">
import { Check, Copy } from "lucide-svelte";
import { copyTextToClipboard } from "#lib/clipboard.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

const { label, text, locale }: { label: string; text: string; locale: Locale } =
	$props();

let copied = $state<boolean | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
	clearTimeout(timer);
	copied = await copyTextToClipboard(text).then(
		() => true,
		() => false,
	);
	timer = setTimeout(() => (copied = null), 2000);
}
</script>

<span class="relative inline-flex shrink-0">
	<button
		type="button"
		class="flex h-8 min-w-8 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50"
		aria-label={label}
		title={label}
		onclick={() => void copy()}
	>
		{#if copied}<Check class="h-3.5 w-3.5 text-success" />{:else}<Copy class="h-3.5 w-3.5" />{/if}
	</button>
	<span
		class="pointer-events-none absolute right-0 bottom-full mb-1 rounded-[4px] bg-bg-elevated px-1.5 py-0.5 text-[11px] whitespace-nowrap text-text-secondary shadow-sm transition-opacity {copied === null ? 'opacity-0' : 'opacity-100'}"
		role="status"
	>
		{copied === null ? "" : copied ? m.connections_copied({}, { locale }) : m.copy_failed({}, { locale })}
	</span>
</span>
