<script lang="ts">
import { HttpError, type RuntimeSessionRecoveryStatus } from "@neta-art/cohub";
import { AlertTriangle, Loader2, Square } from "lucide-svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const {
	spaceId,
	sessionId,
	turnId,
}: { spaceId: string; sessionId: string; turnId: string } = $props();
const locale = $derived(getLocale());
let status = $state<RuntimeSessionRecoveryStatus | null>(null);
let confirming = $state(false);
let busy = $state(false);
let submitted = $state(false);
let error = $state<"load" | "changed" | "failed" | null>(null);
let returnFocus = $state(false);

const canEnd = $derived(
	Boolean(status?.pending && status.turnId === turnId && status.canManage),
);

type Target = { spaceId: string; sessionId: string; turnId: string };
const isCurrent = (target: Target) =>
	spaceId === target.spaceId &&
	sessionId === target.sessionId &&
	turnId === target.turnId;

function load() {
	const target = { spaceId, sessionId, turnId };
	return sdk
		.space(target.spaceId)
		.getSessionRuntime(target.sessionId)
		.then((value) => {
			if (isCurrent(target)) status = value;
		})
		.catch(() => {
			if (!isCurrent(target)) return;
			status = null;
			error = "load";
		});
}

$effect(() => {
	void [spaceId, sessionId, turnId];
	status = null;
	confirming = false;
	busy = false;
	submitted = false;
	error = null;
	void load();
});

const focus = (node: HTMLElement) => node.focus();

function retry() {
	error = null;
	void load();
}

async function confirmStopped() {
	if (!status || !canEnd || busy || submitted) return;
	const target = { spaceId, sessionId, turnId };
	busy = true;
	error = null;
	try {
		await sdk.space(spaceId).confirmRuntimeStopped(sessionId, {
			confirmed: true,
			expectedTurnId: turnId,
			revision: status.revision,
		});
		if (isCurrent(target)) submitted = true;
	} catch (cause) {
		if (!isCurrent(target)) return;
		if (cause instanceof HttpError && cause.status === 409) {
			error = "changed";
			await load();
		} else {
			error = "failed";
		}
	} finally {
		if (isCurrent(target)) {
			busy = false;
			confirming = false;
			returnFocus = true;
		}
	}
}
</script>

<div class="chat-gutter-x pb-2">
	<div class="mx-auto max-w-[var(--chat-content-max-width)] px-5">
		<div class="flex items-start gap-2 rounded-2xl border border-error-soft/30 bg-error-bg px-3.5 py-3 text-sm">
			<AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-error-soft" aria-hidden="true" />
			<div class="flex min-w-0 flex-1 flex-col gap-2">
				<div class="flex flex-col gap-0.5">
					<p class="font-medium text-text-primary">{m.runtime_session_attention_title({}, { locale })}</p>
					<p class="text-[13px] leading-5 text-text-secondary">{m.runtime_session_attention({}, { locale })}</p>
				</div>
				{#if submitted}
					<p role="status" class="text-[13px] text-text-secondary">{m.runtime_confirmation_queued({}, { locale })}</p>
				{:else if canEnd}
					<div class="flex flex-wrap items-center gap-2">
						{#if confirming || busy}
							<button type="button" class="secondary-key min-h-9 px-3" disabled={busy} onclick={() => {
								returnFocus = true;
								confirming = false;
							}} {@attach focus}>
								{m.common_cancel({}, { locale })}
							</button>
							<button type="button" class="danger-key min-h-9 gap-1.5 px-3" disabled={busy} onclick={confirmStopped}>
								{#if busy}<Loader2 class="h-3.5 w-3.5 animate-spin" />{:else}<Square class="h-3.5 w-3.5" />{/if}
								{m.runtime_end_unknown_confirm({}, { locale })}
							</button>
						{:else}
							<button type="button" class="secondary-key min-h-9 gap-1.5 px-3" onclick={() => {
								returnFocus = false;
								confirming = true;
							}} {@attach returnFocus ? focus : undefined}>
								<Square class="h-3.5 w-3.5" />
								{m.runtime_end_unknown({}, { locale })}
							</button>
						{/if}
					</div>
				{/if}
				{#if error === "load"}
					<div class="flex flex-wrap items-center gap-2">
						<p role="alert" class="text-[13px] text-error-soft">{m.runtime_recovery_load_failed({}, { locale })}</p>
						<button type="button" class="secondary-key min-h-9 px-3" onclick={retry}>{m.common_retry({}, { locale })}</button>
					</div>
				{:else if error}
					<p role="alert" class="text-[13px] text-error-soft">{error === "changed" ? m.runtime_recovery_changed({}, { locale }) : m.runtime_end_failed({}, { locale })}</p>
				{/if}
			</div>
		</div>
	</div>
</div>
