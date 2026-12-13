<script lang="ts">
import type { HarnessKind } from "@cohub/protocol/runtime";
import type { ToolVerb } from "@cohub/protocol/tools";
import { ChevronRight, Loader2, Play } from "lucide-svelte";
import { useBackgroundCommands } from "#lib/background-commands-context.svelte.ts";
import BackgroundCommandStop from "#lib/components/BackgroundCommandStop.svelte";
import ImageBlocks from "#lib/components/ImageBlocks.svelte";
import RelatedSessionLink from "#lib/components/RelatedSessionLink.svelte";
import StatusGlyph from "#lib/components/StatusGlyph.svelte";
import ToolInputDetail from "#lib/components/ToolInputDetail.svelte";
import ToolOutputDetail from "#lib/components/ToolOutputDetail.svelte";
import {
	sanitizeToolDomId,
	type ToolCallViewModel,
	toolFilePath,
} from "#lib/components/tool-call-format.ts";
import {
	actsOnDisplay,
	useDisplayReplay,
} from "#lib/display-replay-context.ts";
import {
	formatDurationDetail,
	formatDurationMs,
	isDisplayableDurationMs,
} from "#lib/format-duration.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { backgroundCommandStatus } from "#lib/resource-kit/task-run.ts";
import { NO_SENT_SESSIONS } from "#lib/sent-turns.ts";
import { useSessionRelations } from "#lib/session-relations-context.ts";
import type { OpenWorkspaceFileTarget } from "#lib/workspace-file-links.ts";

type Props = {
	tool: ToolCallViewModel;
	loading?: boolean;
	needsDetails?: boolean;
	defaultExpanded?: boolean;
	autoExpandWhileRunning?: boolean;
	showDuration?: boolean;
	onExpand?: () => void | Promise<void>;
	turnId?: string | null;
	harness?: HarnessKind;
	onOpenFile?: (target: OpenWorkspaceFileTarget) => void;
};

const {
	tool,
	loading = false,
	needsDetails = false,
	defaultExpanded = false,
	autoExpandWhileRunning = false,
	showDuration = true,
	onExpand,
	turnId = null,
	harness = "cohub",
	onOpenFile,
}: Props = $props();

const locale = $derived(getLocale());

let expanded = $state(false);
let userToggled = $state(false);

const statusTone = {
	done: "success",
	running: "activity",
	failed: "error",
} as const;

function toolActivityVerb(verb: ToolVerb): string {
	switch (verb) {
		case "run":
			return m.tool_verb_executing({}, { locale });
		case "edit":
			return m.tool_verb_patching({}, { locale });
		case "search":
			return m.tool_verb_scanning({}, { locale });
		case "list":
			return m.tool_verb_listing({}, { locale });
		case "read":
			return m.tool_verb_reading({}, { locale });
		case "write":
			return m.tool_verb_writing({}, { locale });
		case "delete":
			return m.tool_verb_deleting({}, { locale });
		case "fetch":
			return m.tool_verb_fetching({}, { locale });
		case "delegate":
			return m.tool_verb_delegating({}, { locale });
		case "plan":
			return m.tool_verb_planning({}, { locale });
		case "ask":
			return m.tool_verb_asking({}, { locale });
	}
}

const visibleResult = $derived(tool.partialResult || tool.result || "");
const hasVisibleResult = $derived(Boolean(visibleResult));
const shouldWaitForDetails = $derived(expanded && loading && needsDetails);
const isPlaceholderResult = $derived(
	shouldWaitForDetails && (tool.result === "[]" || tool.result === ""),
);
const quietResult = $derived(
	Boolean(tool.view.quietResult) && tool.status === "done",
);
const showResult = $derived(
	hasVisibleResult &&
		!isPlaceholderResult &&
		!quietResult &&
		(!needsDetails || Boolean(tool.partialResult) || autoExpandWhileRunning),
);
const resultLabel = $derived(
	tool.status === "failed"
		? m.tool_err({}, { locale })
		: m.tool_out({}, { locale }),
);
const filePath = $derived(toolFilePath(tool.view, harness));
const isRunning = $derived(tool.status === "running");
const runningPhase = $derived(tool.phase ?? "drafting");
const runningVerb = $derived(toolActivityVerb(tool.view.verb));
const durationLabel = $derived(
	showDuration && isDisplayableDurationMs(tool.durationMs)
		? formatDurationMs(tool.durationMs, locale)
		: "",
);
const durationTitle = $derived(
	showDuration && isDisplayableDurationMs(tool.durationMs)
		? formatDurationDetail(
				tool.durationMs,
				m.chat_duration({}, { locale }),
				locale,
			)
		: "",
);
const commands = useBackgroundCommands();
const command = $derived(commands?.byToolCall(tool.id) ?? null);
const commandStatus = $derived(
	command && commands
		? backgroundCommandStatus(
				command,
				{
					stopping: commands.stopping(command.id),
					stopError: commands.stopError(command.id),
				},
				locale,
			)
		: null,
);
const commandActive = $derived(commandStatus?.tone === "activity");

const statusLabel = $derived(
	isRunning
		? runningPhase === "drafting"
			? m.tool_receiving_call({}, { locale })
			: runningVerb
		: tool.status === "failed"
			? m.tool_status_failed({}, { locale })
			: tool.status === "done"
				? m.tool_status_done({}, { locale })
				: durationLabel || tool.status,
);
const target = $derived(tool.view.target);
const targetPath = $derived.by(() => {
	if (target?.kind !== "path") return null;
	const cut = target.text.lastIndexOf("/", target.text.length - 2) + 1;
	return { dir: target.text.slice(0, cut), base: target.text.slice(cut) };
});
const hasInput = $derived(
	Boolean(
		tool.view.subtitle ||
			tool.view.primary ||
			tool.view.fields.length ||
			tool.view.sections.length,
	),
);
const detailIdPrefix = $derived(`tool-call-${sanitizeToolDomId(tool.id)}`);
const relations = useSessionRelations();
const replaySpace = useDisplayReplay();
const replayable = $derived(
	Boolean(replaySpace && turnId && tool.status !== "running") &&
		actsOnDisplay(tool.name, tool.input),
);
let replay = $state<
	| typeof import("#lib/features/space/modules/DisplayReplayDialog.svelte").default
	| null
>(null);
let replaying = $state(false);

async function openReplay() {
	replay ??= (
		await import("#lib/features/space/modules/DisplayReplayDialog.svelte")
	).default;
	replaying = true;
}
const sentSessions = $derived(
	relations?.sentByToolCall(tool.id) ?? NO_SENT_SESSIONS,
);

$effect(() => {
	if (userToggled) return;
	if (defaultExpanded || (autoExpandWhileRunning && isRunning)) {
		if (expanded) return;
		expanded = true;
		void onExpand?.();
	} else if (!autoExpandWhileRunning) {
		expanded = false;
	}
});

function toggle() {
	const opening = !expanded;
	expanded = opening;
	userToggled = true;
	if (opening) void onExpand?.();
}

function handleFileClick(e: MouseEvent | KeyboardEvent) {
	e.stopPropagation();
	if (filePath) onOpenFile?.(filePath);
}
</script>

{#if replaying && replay && replaySpace && turnId}
	{@const Replay = replay}
	<Replay spaceId={replaySpace()} {turnId} onClose={() => (replaying = false)} />
{/if}

<div class="group/tool rounded-md">
	<div class="flex items-center gap-1">
		<button
			type="button"
			class="relative flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-md py-1 px-0 text-left transition-colors duration-150 hover:bg-bg-hover/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/35"
			aria-expanded={expanded}
			onclick={toggle}
		>
			<StatusGlyph tone={commandStatus?.tone ?? statusTone[tool.status]} motion={isRunning || commandActive ? "active" : "none"} soft={!commandStatus && tool.status === "done"} class="[--status-glyph-size:6px]" />
			<span class="w-[var(--tool-label-width,3.25rem)] shrink-0 truncate font-mono text-[13px] text-text-tertiary" title={tool.view.label === tool.name ? undefined : tool.name}>{tool.view.label}</span>
			{#if filePath}
				<span
					role="link"
					tabindex="0"
					class="min-w-0 max-w-[56%] truncate font-mono text-[13px] text-text-secondary/85 underline-offset-2 transition-colors hover:text-text-primary hover:underline hover:decoration-brand/35 sm:max-w-[68%]"
					onclick={handleFileClick}
					onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleFileClick(e); } }}
					title={m.tool_open_file({}, { locale })}
				>{filePath}</span>
			{:else if targetPath}
				<span class="flex min-w-0 flex-1 font-mono text-[13px] text-text-placeholder" title={target?.text}>
					<span class="min-w-0 truncate">{targetPath.dir}</span>
					<span class="max-w-full shrink-0 truncate text-text-secondary/85">{targetPath.base}</span>
				</span>
			{:else if target}
				<span class="min-w-0 flex-1 truncate font-mono text-[13px] text-text-placeholder">{target.kind === "command" ? `$ ${target.text}` : target.text}</span>
			{:else}
				<span class="min-w-0 flex-1"></span>
			{/if}
			{#if commandStatus}
				<span class={`ml-auto shrink-0 text-[11px] tabular-nums ${commandActive ? 'text-brand/75' : commandStatus.tone === 'error' ? 'text-status-error' : 'text-text-placeholder'}`}>{commandStatus.label}</span>
			{:else}
				<span class={`ml-auto shrink-0 text-[11px] tabular-nums ${isRunning ? 'text-brand/75' : tool.status === 'failed' ? 'text-status-error' : 'text-text-placeholder'}`} title={durationTitle || undefined}>
					{statusLabel}
				</span>
			{/if}
			<span class="grid size-3.5 shrink-0 place-items-center text-text-tertiary">
				{#if loading && expanded}
					<Loader2 class="h-3.5 w-3.5 animate-spin text-text-placeholder" />
				{:else}
					<ChevronRight class="size-3.5 motion-safe:transition-transform {expanded ? 'rotate-90' : ''}" />
				{/if}
			</span>
		</button>
		{#if command}<BackgroundCommandStop run={command} />{/if}
		{#if replayable}
			<button
				type="button"
				class="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-text-tertiary transition-colors hover:bg-bg-hover/50 hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/35"
				onclick={() => void openReplay()}
			><Play class="h-3 w-3" />{m.display_replay_open({}, { locale })}</button>
		{/if}
	</div>

	{#if commandStatus?.detail}
		<p class="pl-4 text-[12px] leading-snug text-status-error">{commandStatus.detail}</p>
	{/if}
	{#if expanded}
		<div class="ml-[3px] border-l border-border-subtle/70 py-1 pl-[21px] pr-2 max-sm:pl-3 max-sm:pr-1">
			{#if shouldWaitForDetails}
				<div class="inline-flex items-center gap-1.5 py-0.5 text-[12px] leading-snug text-text-placeholder">
					<Loader2 class="h-3 w-3 animate-spin" />
					{m.tool_loading_details({}, { locale })}
				</div>
			{:else}
				<div class="space-y-2">
					{#if hasInput}
						<div class="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2 max-sm:grid-cols-[1.25rem_minmax(0,1fr)] max-sm:gap-1.5">
							<div class="pt-[3px] font-mono text-[10px] uppercase leading-none tracking-wide text-text-placeholder select-none">{m.tool_in({}, { locale })}</div>
							<ToolInputDetail view={tool.view} idPrefix={detailIdPrefix} autoFollow={isRunning} />
						</div>
					{/if}
					{#if showResult}
						<div class="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2">
							<div class="pt-[3px] font-mono text-[10px] uppercase leading-none tracking-wide select-none {tool.status === 'failed' ? 'text-status-error' : 'text-text-placeholder'}">{resultLabel}</div>
							<div class="min-w-0 space-y-2">
								<ToolOutputDetail value={visibleResult} failed={tool.status === 'failed'} partial={tool.resultPartial} idPrefix={detailIdPrefix} />
								{#if tool.resultImages}
									<ImageBlocks blocks={tool.resultImages} />
								{/if}
							</div>
						</div>
					{:else if tool.resultOmitted}
						<div class="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2">
							<div class="pt-[3px] font-mono text-[10px] uppercase leading-none tracking-wide text-text-placeholder select-none">{m.tool_out({}, { locale })}</div>
							<div class="text-[12px] leading-snug text-text-placeholder">{m.tool_result_omitted({}, { locale })}</div>
						</div>
					{:else if isRunning}
						<div class="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2">
							<div class="pt-[3px] font-mono text-[10px] uppercase leading-none tracking-wide text-text-placeholder select-none">{m.tool_out({}, { locale })}</div>
							<div class="text-[12px] leading-snug text-text-placeholder">{runningPhase === 'drafting' ? m.tool_receiving_call({}, { locale }) : m.tool_running_verb({ verb: runningVerb }, { locale })}</div>
						</div>
					{/if}
					{#if sentSessions.length > 0}
						<div class="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-2 max-sm:grid-cols-[1.25rem_minmax(0,1fr)] max-sm:gap-1.5">
							<div class="pt-[3px] font-mono text-[10px] uppercase leading-none tracking-wide text-text-placeholder select-none">{m.tool_to({}, { locale })}</div>
							<div class="flex min-w-0 flex-col items-start gap-0.5">
								{#each sentSessions as session (`${session.spaceId}:${session.sessionId}`)}
									<RelatedSessionLink ref={session} class="flex min-h-[18px] max-w-full min-w-0 items-center gap-1.5 text-[12px] leading-snug text-text-secondary underline-offset-2 transition-colors [&[href]]:hover:text-text-primary [&[href]]:hover:underline [&[href]]:hover:decoration-brand/35">
										{#snippet children({ label, status })}
											{#if status === "loading"}
												<span class="h-2.5 w-28 rounded-[3px] bg-bg-surface" aria-hidden="true"></span>
											{:else}
												<span class="min-w-0 truncate {status === 'unavailable' ? 'text-text-placeholder' : ''}">{label}</span>
											{/if}
											{#if session.count > 1}
												<span class="shrink-0 tabular-nums text-text-placeholder">×{session.count}</span>
											{/if}
										{/snippet}
									</RelatedSessionLink>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</div>
