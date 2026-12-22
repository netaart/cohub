<script lang="ts">
import { Check, Copy } from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	command,
	locale,
	wrap = false,
}: {
	command: string;
	locale: Locale;
	/** Shows all of a long command on several lines instead of scrolling one. */
	wrap?: boolean;
} = $props();

let outcome = $state<"idle" | "copied" | "failed">("idle");
let message = $state("");
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
	clearTimeout(timer);
	message = "";
	try {
		await navigator.clipboard.writeText(command);
		outcome = "copied";
	} catch {
		outcome = "failed";
	}
	// The status bubble is the live region: fill it after clearing so a repeat is announced again.
	requestAnimationFrame(() => {
		message =
			outcome === "copied"
				? m.machines_copied({}, { locale })
				: m.machines_copy_failed({}, { locale });
	});
	timer = setTimeout(() => {
		outcome = "idle";
		message = "";
	}, 2000);
}
</script>

<div class="flex min-w-0 {wrap ? 'items-start' : 'items-center'} rounded-[5px] border border-border-subtle bg-bg-input">
	<code class="min-w-0 flex-1 select-all px-2.5 py-2 font-mono text-[12px] text-text-primary {wrap ? 'max-h-40 overflow-y-auto whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-nowrap'}">{command}</code>
	<span class="relative flex shrink-0">
		<button
			type="button"
			class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand/50 sm:h-8 sm:w-8"
			aria-label={m.machines_copy_command({}, { locale })}
			title={m.machines_copy_command({}, { locale })}
			onclick={() => void copy()}
		>
			{#if outcome === "copied"}<Check class="h-4 w-4 text-text-secondary" aria-hidden="true" />{:else}<Copy class="h-4 w-4" aria-hidden="true" />{/if}
		</button>
		<span
			role="status"
			class="pointer-events-none absolute right-0 bottom-full mb-1 whitespace-nowrap rounded-[4px] bg-bg-elevated px-1.5 py-0.5 text-[11px] transition-opacity motion-reduce:transition-none {message ? 'opacity-100' : 'opacity-0'} {outcome === 'failed' ? 'text-error-soft' : 'text-text-secondary'}"
		>{message}</span>
	</span>
</div>
