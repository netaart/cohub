<script lang="ts">
import { LoaderCircle, Mic, MicOff, PhoneOff } from "lucide-svelte";
import ComposerSurface from "#lib/components/composer/ComposerSurface.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import type { VoiceCallSession } from "./voice-call.svelte.ts";

let {
	call,
	orb = $bindable(null),
}: {
	call: VoiceCallSession;
	orb?: HTMLElement | null;
} = $props();

const locale = $derived(getLocale());
const CAPTION_CHARS = 160;
const tail = (text: string) =>
	text.length > CAPTION_CHARS ? `…${text.slice(-CAPTION_CHARS)}` : text;

let now = $state(Date.now());
$effect(() => {
	if (call.startedAt == null) return;
	const timer = setInterval(() => {
		now = Date.now();
	}, 1000);
	return () => clearInterval(timer);
});

const elapsed = $derived.by(() => {
	if (call.startedAt == null) return "";
	const seconds = Math.max(0, Math.floor((now - call.startedAt) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
});
</script>

<ComposerSurface>
	<div class="flex min-h-11 items-center gap-3 px-1.5">
		<span
			bind:this={orb}
			class="voice-call-orb relative h-3 w-3 shrink-0 rounded-full"
			data-state={call.state}
			data-speaking={call.speaking || undefined}
			data-muted={call.muted || undefined}
			aria-hidden="true"
		></span>
		<div class="min-w-0 flex-1 text-[13px] leading-5" aria-live="polite">
			{#if call.userText}
				<p class="truncate text-text-tertiary">{tail(call.userText)}</p>
			{/if}
			{#if call.assistantText}
				<p class="line-clamp-2 text-text-primary">{tail(call.assistantText)}</p>
			{/if}
			{#if call.agentFailed}
				<p class="truncate text-error">{m.voice_call_agent_failed({}, { locale })}</p>
			{:else if !call.assistantText && !call.userText}
				<p class="text-text-placeholder">
					{call.state === "connecting"
						? m.voice_call_connecting({}, { locale })
						: m.composer_voice_listening({}, { locale })}
				</p>
			{/if}
		</div>
		{#if call.agentWorking}
			<span
				class="shrink-0 text-text-tertiary"
				role="status"
				title={m.voice_call_agent_working({}, { locale })}
				aria-label={m.voice_call_agent_working({}, { locale })}
			>
				<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
			</span>
		{/if}
		{#if elapsed}
			<span class="shrink-0 text-[11px] tabular-nums text-text-tertiary">{elapsed}</span>
		{/if}
		<button
			type="button"
			class={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${call.muted ? "bg-bg-hover-strong text-text-primary" : "text-text-tertiary hover:bg-bg-hover hover:text-text-primary"}`}
			aria-pressed={call.muted}
			aria-label={call.muted ? m.voice_call_unmute({}, { locale }) : m.voice_call_mute({}, { locale })}
			title={call.muted ? m.voice_call_unmute({}, { locale }) : m.voice_call_mute({}, { locale })}
			onclick={() => call.toggleMute()}
		>
			{#if call.muted}<MicOff class="h-4 w-4" />{:else}<Mic class="h-4 w-4" />{/if}
		</button>
		<button
			type="button"
			class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-error text-white transition-opacity hover:opacity-90"
			aria-label={m.voice_call_end({}, { locale })}
			title={m.voice_call_end({}, { locale })}
			onclick={() => call.end()}
		>
			<PhoneOff class="h-4 w-4" />
		</button>
	</div>
</ComposerSurface>

<style>
	.voice-call-orb {
		background: var(--text-tertiary);
		box-shadow: 0 0 0 calc(var(--voice-level, 0) * 7px)
			color-mix(in srgb, var(--brand) 22%, transparent);
		transition:
			background-color var(--motion-fast) var(--ease-out),
			box-shadow 90ms linear;
	}

	.voice-call-orb[data-state="live"] {
		background: var(--brand);
	}

	.voice-call-orb[data-state="connecting"] {
		animation: voice-call-wait 1.2s var(--ease-out) infinite alternate;
	}

	.voice-call-orb[data-speaking] {
		animation: voice-call-speak 0.9s ease-in-out infinite alternate;
	}

	.voice-call-orb[data-muted] {
		background: var(--text-tertiary);
		box-shadow: none;
	}

	@keyframes voice-call-wait {
		to {
			opacity: 0.35;
		}
	}

	@keyframes voice-call-speak {
		to {
			box-shadow: 0 0 0 6px color-mix(in srgb, var(--brand) 18%, transparent);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.voice-call-orb {
			animation: none !important;
			box-shadow: none;
		}
	}
</style>
