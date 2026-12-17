<script lang="ts">
import type { ColdResendEstimate } from "@neta-art/cohub";
import { Shrink } from "lucide-svelte";
import { formatTokenCount, formatUsageCost } from "#lib/format-usage.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";

let {
	coldResend,
	onskip,
}: {
	coldResend: ColdResendEstimate | null;
	onskip: () => void;
} = $props();

const locale = $derived(getLocale());
</script>

{#if coldResend}
	<div class="chat-gutter-x">
		<div
			class="mx-auto flex max-w-[var(--chat-content-max-width)] items-center gap-2 pb-1 text-[12px] text-text-tertiary"
			role="status"
		>
			<Shrink class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			<span class="line-clamp-2 min-w-0 flex-1">
				{m.session_cache_cold({ tokens: formatTokenCount(coldResend.contextTokens) }, { locale })}
			</span>
			<button
				type="button"
				class="shrink-0 rounded px-1.5 py-0.5 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
				onclick={onskip}
			>
				{m.session_cache_skip_compact({ cost: formatUsageCost(coldResend.costUsd, locale) }, { locale })}
			</button>
		</div>
	</div>
{/if}
