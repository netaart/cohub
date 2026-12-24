<script lang="ts">
import { WifiOff } from "lucide-svelte";
import { fade } from "svelte/transition";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { DURATION_PANEL } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

const locale = $derived(getLocale());
</script>

{#if syncStatus.phase === "offline"}
	<div
		class="offline-indicator toast-surface"
		role="status"
		transition:fade={{ duration: DURATION_PANEL }}
	>
		<WifiOff class="h-3.5 w-3.5 shrink-0 text-text-tertiary" aria-hidden="true" />
		<span>{m.sync_waiting_network({}, { locale })}</span>
	</div>
{/if}

<style>
	.offline-indicator {
		position: fixed;
		left: 50%;
		top: calc(var(--safe-area-top, 0px) + 0.5rem);
		z-index: var(--z-lightbox);
		display: flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.25rem 0.625rem;
		border-radius: 999px;
		font-size: 12px;
		line-height: 1.4;
		color: var(--text-secondary);
		transform: translateX(-50%);
		pointer-events: none;
	}
</style>
