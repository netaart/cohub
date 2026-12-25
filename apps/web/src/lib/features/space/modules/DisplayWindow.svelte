<script lang="ts">
import type {
	DisplayRecordingMeta,
	SpaceDisplaysApi,
	SpacePresenceUser,
} from "@neta-art/cohub";
import { Bot, Disc, Film } from "lucide-svelte";
import { onDestroy, untrack } from "svelte";
import { MediaQuery } from "svelte/reactivity";
import { presentDeviceDisplay } from "#lib/device-display.svelte.ts";
import { formatBytes } from "#lib/format-bytes.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { cachedRuntimeStatus } from "../runtime-status.svelte.ts";
import DisplayRecordings from "./DisplayRecordings.svelte";
import DisplayReplayDialog from "./DisplayReplayDialog.svelte";
import DisplayScreen from "./DisplayScreen.svelte";
import { createDisplayRecording } from "./display-recording.svelte.ts";
import { displayReadiness } from "./display-recovery.ts";
import { formatClock } from "./display-replay.ts";
import { createDisplayView } from "./display-view.svelte.ts";
import PreviewHeader from "./PreviewHeader.svelte";
import type { PreviewChrome, PreviewHeaderAction } from "./preview-header.ts";
import type { Window } from "./windows.ts";

type Props = {
	spaceId: string;
	displayId: string;
	active: boolean;
	windows: Window[];
	chrome: PreviewChrome;
	isMobile: boolean;
	canControl: boolean;
	people: SpacePresenceUser[];
	onActivateWindow: (kind: Window["kind"], key: string) => void;
	onCloseWindow: (kind: Window["kind"], key: string) => void;
};

const {
	spaceId,
	displayId,
	active,
	windows,
	chrome,
	isMobile,
	canControl,
	people,
	onActivateWindow,
	onCloseWindow,
}: Props = $props();

const locale = $derived(getLocale());
const coarse = new MediaQuery("(pointer: coarse)");
const displays = () => sdk.space(spaceId).displays;
const view = createDisplayView(
	{
		connect: (control) => displays().connect(displayId, { control }),
		info: async () =>
			(await displays().list()).displays.find(
				(item) => item.id === displayId,
			) ?? null,
	},
	() => canControl,
);
const display = $derived(view.display);
const live = $derived(view.phase.kind === "live");
let screen = $state<DisplayScreen>();

const recorder = createDisplayRecording({
	spaceId: () => spaceId,
	displayId: () => displayId,
	display: () => display,
	onError: () => screen?.flash(m.display_record_failed({}, { locale })),
});
const canRecord = $derived(canControl && display?.record === true);
let showRecordings = $state(false);
let replaying = $state<DisplayRecordingMeta | null>(null);

$effect(() => {
	if (active) return presentDeviceDisplay({ spaceId, display: displayId });
});

$effect(() => {
	const next = displayReadiness(cachedRuntimeStatus(spaceId), displayId);
	untrack(() => view.observe(next));
});

onDestroy(() => {
	view.dispose();
	recorder.dispose();
});

async function agentAction(
	action: (displays: SpaceDisplaysApi) => Promise<unknown>,
) {
	try {
		await action(displays());
	} catch {
		screen?.flash(m.display_action_failed({}, { locale }));
	}
}

const actions = $derived.by((): PreviewHeaderAction[] => [
	{
		id: "record",
		label: coarse.current
			? m.display_record_start({}, { locale })
			: `${m.display_record_start({}, { locale })} (${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌥⇧R" : "Alt+Shift+R"})`,
		icon: Disc,
		primary: true,
		hidden: !canRecord || recorder.running,
		run: () => void recorder.toggle(),
	},
	{
		id: "record-auto",
		label: m.display_record_auto({}, { locale }),
		icon: Bot,
		active: recorder.auto,
		hidden: !canRecord,
		run: () => void recorder.toggle(true),
	},
	{
		id: "recordings",
		label: m.display_recordings({}, { locale }),
		icon: Film,
		active: showRecordings,
		hidden: display?.record !== true,
		run: () => {
			showRecordings = !showRecordings;
		},
	},
]);

function onWindowKey(event: KeyboardEvent) {
	if (!active || !canRecord || coarse.current) return;
	if (
		event.altKey &&
		event.shiftKey &&
		event.code === "KeyR" &&
		!event.metaKey &&
		!event.ctrlKey
	) {
		event.preventDefault();
		void recorder.toggle();
	}
}
</script>

<svelte:window onkeydown={onWindowKey} />

{#if replaying}
	<DisplayReplayDialog {spaceId} recording={replaying} onClose={() => (replaying = null)} />
{/if}

<DisplayScreen bind:this={screen} {view} label={displayId} {active} {canControl} {people} {actions}>
	{#snippet header({ actions, status })}
		<PreviewHeader
			{windows}
			variant={isMobile ? "mobile" : "dock"}
			{actions}
			{chrome}
			onActivate={onActivateWindow}
			onClose={onCloseWindow}
		>
			{#snippet controls()}
				{@render status()}
				{#if recorder.running}
					<button
						type="button"
						class="display-rec"
						class:is-paused={recorder.paused}
						disabled={!canRecord}
						title={recorder.paused ? m.display_record_paused({}, { locale }) : m.display_record_stop({}, { locale })}
						aria-label={m.display_record_stop({}, { locale })}
						onclick={() => void recorder.toggle()}
					>
						<span class="display-rec-dot" aria-hidden="true"></span>
						<span>{formatClock(recorder.elapsed)}</span>
					</button>
				{/if}
			{/snippet}
		</PreviewHeader>
	{/snippet}
	{#snippet overlay()}
		{#if showRecordings}
			<div class="display-recordings">
				<DisplayRecordings {spaceId} canEdit={canControl} refreshKey={recorder.ended} onPlay={(item) => (replaying = item)} />
			</div>
		{/if}
	{/snippet}
	{#snippet floating(controllable)}
		{#if recorder.saved}
			{@const saved = recorder.saved}
			<button type="button" class="display-chip" onclick={() => { replaying = saved; recorder.dismissSaved(); }}>
				<Film class="h-4 w-4" />
				<span>{m.display_record_saved({ length: formatClock((saved.endedAt ?? saved.since) - saved.since), size: formatBytes(saved.bytes) }, { locale })}</span>
			</button>
		{:else if live && display?.handover && !display.held}
			<div class="display-pill is-asking" role="status">{m.runtime_display_needs_you({ reason: display.handover.reason }, { locale })}</div>
			{#if controllable}
				<div class="display-chips">
					<button type="button" class="display-chip" onclick={() => void agentAction((displays) => displays.interrupt(displayId))}>{m.display_stop_agent({}, { locale })}</button>
					<button type="button" class="display-chip" onclick={() => void agentAction((displays) => displays.handback(displayId))}>{m.display_handback({}, { locale })}</button>
				</div>
			{/if}
		{:else if live && display?.held}
			<div class="display-pill" role="status">{m.runtime_display_held({}, { locale })}</div>
		{:else if live && display?.activity}
			<div class="display-pill" role="status">{display.activity.label ? m.runtime_display_activity({ label: display.activity.label }, { locale }) : m.runtime_display_working({}, { locale })}</div>
			{#if controllable}
				<button type="button" class="display-chip" onclick={() => void agentAction((displays) => displays.interrupt(displayId))}>{m.display_stop_agent({}, { locale })}</button>
			{/if}
		{/if}
	{/snippet}
</DisplayScreen>

<style>
	.display-rec {
		display: inline-flex;
		flex: 0 0 auto;
		align-items: center;
		gap: 5px;
		height: 22px;
		padding: 0 8px;
		border: 0;
		border-radius: 999px;
		background: color-mix(in srgb, var(--error-700) 14%, transparent);
		color: var(--error-700);
		font: inherit;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}
	.display-rec:hover:not(:disabled) {
		background: color-mix(in srgb, var(--error-700) 22%, transparent);
	}
	.display-rec:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}
	.display-rec-dot {
		width: 7px;
		height: 7px;
		border-radius: 999px;
		background: currentColor;
		animation: display-rec-pulse 1.6s ease-in-out infinite;
	}
	.display-rec.is-paused {
		color: var(--text-tertiary);
		background: var(--bg-hover);
	}
	.display-rec.is-paused .display-rec-dot {
		animation: none;
	}
	@keyframes display-rec-pulse {
		50% {
			opacity: 0.35;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.display-rec-dot {
			animation: none;
		}
	}
	.display-recordings {
		position: absolute;
		top: 8px;
		right: 8px;
		bottom: 8px;
		z-index: 2;
		display: flex;
		width: min(320px, calc(100% - 16px));
		flex-direction: column;
		justify-content: flex-start;
	}
</style>
