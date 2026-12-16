<script lang="ts">
import { readAskAnswerRecord, readTurnHooksMeta } from "@cohub/protocol";
import type { ContentBlock } from "@cohub/protocol/core";
import {
	canForkTurn,
	collectToolMetrics,
	readReplyBlockRole,
	readReplyStatus,
	readSessionTurnOrigin,
	readSystemPrompt,
	readTurnInitiator,
	readTurnMetrics,
	readTurnStats,
	requestMetricSchema,
} from "@cohub/protocol/model";
import {
	isModelThinkingLevel,
	harnessLabel as labelForHarness,
	resolveHarness,
} from "@neta-art/cohub";
import {
	ArrowDownLeft,
	ArrowLeftRight,
	Check,
	ChevronDown,
	Copy,
	GitFork,
	Loader2,
	TriangleAlert,
} from "lucide-svelte";
import { type Snippet, tick, untrack } from "svelte";
import AskAnswerRecord from "#lib/components/AskAnswerRecord.svelte";
import HarnessIcon from "#lib/components/composer/HarnessIcon.svelte";
import MessageContentFlow from "#lib/components/MessageContentFlow.svelte";
import RelatedSessionLink from "#lib/components/RelatedSessionLink.svelte";
import StatsContent, {
	type StatsIdentity,
} from "#lib/components/StatsContent.svelte";
import StatsPopover from "#lib/components/StatsPopover.svelte";
import TurnSpeechButton from "#lib/components/TurnSpeechButton.svelte";
import UserIdentity from "#lib/components/UserIdentity.svelte";
import { copyWithFeedback } from "#lib/copy-feedback.ts";
import {
	formatDurationDetail,
	formatDurationMs,
	isDisplayableDurationMs,
} from "#lib/format-duration.ts";
import {
	formatTokenCount,
	formatUsageBreakdown,
	formatUsageCost,
	formatUsageDetail,
	getContextUsagePercent,
	getDisplayInputTokens,
	getUsageCostTotal,
	markEstimatedCost,
} from "#lib/format-usage.ts";
import { useHookLogsHref } from "#lib/hook-logs.ts";
import { formatDateTime } from "#lib/i18n/format.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { provideMarkdownWorkspaceAsset } from "#lib/markdown-asset-context.ts";
import { extractSpaceMentionsFromText } from "#lib/mentions/space.ts";
import {
	findModelCatalogItem,
	formatThinkingLevelFull,
	formatThinkingLevelShort,
	getModelDisplayName,
	getRequestedServiceTier,
	getRequestedThinkingLevel,
	isFastServiceTier,
	LOCAL_DEFAULT_MODEL_ID,
	type ModelCatalogItem,
} from "#lib/model-catalog.ts";
import { m } from "#lib/paraglide/messages.js";
import { readSentFrom } from "#lib/sent-turns.ts";
import type { ChatMessage } from "#lib/session-tree.ts";
import { createSpaceWorkspaceAssetResolver } from "#lib/space-workspace-assets.ts";
import { buildTurnTimeline, type StatsContext } from "#lib/stats-view-model.ts";
import { sessionInitiatorName } from "#lib/stores/chats-filter.ts";
import {
	formatCompactAbsoluteTime,
	formatFullAbsoluteTime,
} from "#lib/time-format.ts";
import type { OpenWorkspaceFileTarget } from "#lib/workspace-file-links.ts";

type Props = {
	message: ChatMessage;
	modelsCatalog?: ModelCatalogItem[];
	onMarkdownRenderStart?: (message: ChatMessage) => void;
	onMarkdownRendered?: (message: ChatMessage) => void;
	onBodyToggle?: () => void;
	showToolCalls?: boolean;
	showMeta?: boolean;
	onOpenFile?: (target: OpenWorkspaceFileTarget) => void;
	onOpenUrl?: (href: string, event: MouseEvent) => void | Promise<void>;
	onForkTurn?: () => void;
	forkDisabled?: boolean;
	forking?: boolean;
	/** Rendered under the message content, above its meta bar. */
	beforeMeta?: Snippet;
};

const {
	message,
	modelsCatalog,
	onMarkdownRenderStart,
	onMarkdownRendered,
	onBodyToggle,
	showToolCalls = true,
	showMeta = true,
	onOpenFile,
	onOpenUrl,
	onForkTurn,
	forkDisabled = false,
	forking = false,
	beforeMeta,
}: Props = $props();

const locale = $derived(getLocale());
let pendingMarkdownSegments = $state(0);
let markdownStartedForSignature = $state("");

const isStreaming = $derived(message.meta?.streaming === true);
let thinkingToggled = $state<boolean | null>(null);
const thinkingExpanded = $derived(thinkingToggled ?? isStreaming);

const textSignature = $derived(
	(message.content ?? [])
		.filter((block) => block.type === "text")
		.map((block) => (block.type === "text" ? block.text : ""))
		.join("\n\n"),
);

function handleMarkdownSegmentRendered() {
	pendingMarkdownSegments = Math.max(0, pendingMarkdownSegments - 1);
	if (pendingMarkdownSegments === 0) onMarkdownRendered?.(message);
}

function handleMarkdownSegmentStart() {
	if (markdownStartedForSignature !== textSignature) {
		markdownStartedForSignature = textSignature;
		pendingMarkdownSegments = 0;
		onMarkdownRenderStart?.(message);
	}
	pendingMarkdownSegments += 1;
}

const assistantBillingStopped = $derived(
	message.meta?.turn?.summary?.reason === "billing",
);

const assistantAbortMessage = $derived(
	message.role === "assistant" && message.meta?.stopReason === "aborted"
		? assistantBillingStopped
			? m.chat_billing_stopped_notice({}, { locale })
			: m.chat_user_stopped_generation({}, { locale })
		: "",
);

const assistantErrorMessage = $derived(
	message.role === "assistant" &&
		!assistantAbortMessage &&
		(message.meta?.messageKind === "assistant_error" ||
			message.meta?.stopReason === "error")
		? (message.meta?.errorMessage ?? m.chat_unknown_error({}, { locale }))
		: "",
);

const usageLimit = $derived.by(() => {
	const value = message.meta?.turn?.meta?.usageLimit as
		| { resetAt?: string | null }
		| null
		| undefined;
	return assistantErrorMessage && value && typeof value === "object"
		? value
		: null;
});

const isCancelledBeforeDispatch = $derived(
	message.role === "user" &&
		message.meta?.turn?.status === "cancelled" &&
		message.meta?.turn?.meta?.cancelledBeforeDispatch === true,
);

const cancelledByDisplay = $derived.by(() => {
	const userId = message.meta?.turn?.meta?.cancelledByUserId;
	if (typeof userId !== "string" || !userId.trim()) return "";
	if (message.authorProfile?.userUuid === userId)
		return message.authorProfile.displayName;
	return userId.replaceAll("-", "").slice(0, 8);
});

const reply = $derived.by(() => {
	const origin =
		message.role === "user"
			? readSessionTurnOrigin(message.meta?.turn?.meta)
			: null;
	if (origin?.kind !== "reply") return null;
	const content = message.content ?? [];
	const header = content.find(
		(block) => readReplyBlockRole(block) === "header",
	);
	const status = content.find(
		(block) => readReplyBlockRole(block) === "status",
	);
	return {
		source: { spaceId: origin.spaceId, sessionId: origin.sessionId },
		label:
			header?.type === "text"
				? (extractSpaceMentionsFromText(header.text)[0]?.label ?? "")
				: "",
		status: readReplyStatus(content),
		statusDetail: status?.type === "text" ? status.text : "",
		body: content.filter((block) => readReplyBlockRole(block) === null),
	};
});
const replySpaceId = untrack(() => reply?.source.spaceId);
if (replySpaceId)
	provideMarkdownWorkspaceAsset(
		createSpaceWorkspaceAssetResolver(replySpaceId),
	);

const replyStatusLabel = $derived(
	reply?.status === "failed"
		? m.reply_status_failed({}, { locale })
		: reply?.status === "interrupted"
			? m.reply_status_interrupted({}, { locale })
			: reply?.status === "cancelled"
				? m.reply_status_cancelled({}, { locale })
				: "",
);

const askAnswer = $derived(
	message.role === "user"
		? readAskAnswerRecord(message.meta?.turn?.meta, message.content ?? [])
		: null,
);

const isUserMessage = $derived(message.role === "user" && !reply);
const isNote = $derived(
	isUserMessage && message.meta?.turn?.executionKind === "note",
);

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}

const turnMeta = $derived(asRecord(message.meta?.turn?.meta));
const hookLogsHref = useHookLogsHref();
const hookOriginal = $derived(
	isUserMessage ? (readTurnHooksMeta(turnMeta)?.original ?? null) : null,
);
let showSent = $state(false);
const displayContent = $derived(
	hookOriginal && !showSent ? hookOriginal : message.content,
);
const turnContext = $derived(asRecord(turnMeta?.context));
const turnClientMessageId = $derived.by(() => {
	const value = turnMeta?.clientMessageId;
	return typeof value === "string" && value.trim() ? value.trim() : "";
});

const isBackgroundTaskUserMessage = $derived(
	message.role === "user" &&
		(readSessionTurnOrigin(turnMeta)?.kind === "background_task" ||
			turnContext?.kind === "background_bash_task" ||
			turnClientMessageId.startsWith("background-bash-task:")),
);

const backgroundTaskRunId = $derived.by(() => {
	const value = turnContext?.taskRunId;
	return typeof value === "string" && value.trim() ? value.trim() : "";
});

const backgroundTaskDetail = $derived(
	backgroundTaskRunId
		? m.chat_bg_bash_task_id({ id: backgroundTaskRunId }, { locale })
		: m.chat_bg_bash_task({}, { locale }),
);

const sentFrom = $derived(
	message.role === "user" ? readSentFrom(message.meta?.turn) : null,
);

const initiatorLabel = $derived.by(() => {
	if (!isUserMessage || sentFrom || isBackgroundTaskUserMessage) return "";
	const initiator = readTurnInitiator(turnMeta);
	return initiator === "human" ? "" : sessionInitiatorName(initiator, locale);
});

const systemPrompt = $derived.by(() => {
	if (message.meta?.messageKind !== "system_prompt") return null;
	const meta = asRecord(message.meta.turn?.meta) ?? {};
	const prompt = readSystemPrompt(message.content, meta);
	const filename =
		prompt?.filename ??
		(typeof meta.filename === "string" && meta.filename ? meta.filename : null);
	return { text: prompt?.text ?? "", filename };
});

const messageContainerClass = $derived(
	isUserMessage
		? "ml-auto grid w-fit max-w-[var(--chat-user-message-max-width)]"
		: "w-full",
);

const messageBubbleClass = $derived.by(() => {
	const base = "px-[var(--chat-msg-inset)] py-2 text-[14px] leading-[1.7]";
	if (reply || systemPrompt)
		return `${base} rounded-xl border border-border-subtle/70 bg-bg-hover/30 ${systemPrompt ? "text-text-secondary" : "text-text-primary"}`;
	if (message.role === "user") {
		const user = `${base} justify-self-end`;
		if (isCancelledBeforeDispatch)
			return `${user} rounded-xl rounded-br-md bg-bg-hover/60 text-text-tertiary`;
		if (isBackgroundTaskUserMessage)
			return `${user} rounded-xl rounded-br-md border border-border-subtle/70 bg-bg-hover/45 text-text-secondary`;
		return `${user} rounded-[var(--chat-user-message-radius)] rounded-br-[var(--chat-user-message-tail-radius)] bg-[var(--chat-user-message-bg)] text-[var(--chat-user-message-fg)] ring-1 ring-inset ring-[color:var(--chat-user-message-border)]`;
	}
	if (message.role === "assistant") {
		return assistantErrorMessage
			? `${base} rounded-xl bg-status-error/5 text-text-primary`
			: `${base} bg-[var(--chat-assistant-message-bg)] text-[var(--chat-assistant-message-fg)]`;
	}
	if (message.role === "system") return `${base} bg-info-bg text-info-soft`;
	return `${base} bg-error-bg text-error-soft`;
});

const defaultExpandToolCalls = $derived(
	message.role === "assistant" &&
		message.meta?.messageKind === "assistant_final" &&
		message.meta?.streaming !== true &&
		(message.content ?? []).some((block) => block.type === "tool_use"),
);

const canFork = $derived(
	Boolean(
		onForkTurn &&
			message.meta?.turn &&
			canForkTurn(message.meta.turn) &&
			message.role === "assistant" &&
			message.meta?.messageKind &&
			["assistant_final", "assistant_error", "assistant_interrupted"].includes(
				message.meta.messageKind,
			) &&
			message.meta?.streaming !== true,
	),
);

function fallbackUserName(uuid?: string | null): string {
	if (!uuid) return m.common_user({}, { locale });
	const compact = uuid.replaceAll("-", "");
	return compact.slice(0, 8) || m.common_user({}, { locale });
}

const userDisplayName = $derived(
	message.authorProfile?.displayName?.trim() ||
		fallbackUserName(message.authorUuid),
);

function toggleThinking() {
	thinkingToggled = !thinkingExpanded;
}

// ─── Meta bar: time, model, tokens, copy ───

const timeDisplay = $derived(formatCompactAbsoluteTime(message.createdAt));
const fullDateTime = $derived(
	formatFullAbsoluteTime(message.createdAt, { seconds: true }),
);

// Model display: default show model name (matched from catalog), fallback to model id
const modelMatch = $derived(
	findModelCatalogItem(modelsCatalog, {
		provider: message.meta?.provider,
		model: message.meta?.model,
	}),
);

const modelName = $derived(
	getModelDisplayName(modelsCatalog, {
		provider: message.meta?.provider,
		model: message.meta?.model,
	}),
);

const modelDisplayName = $derived(message.meta?.model ? modelName : "");

const turnHooks = $derived.by(() => readTurnHooksMeta(statsTurnMeta));
const hookModelSource = $derived.by(() => {
	const requested = turnHooks?.requested;
	return requested?.model && requested.model !== message.meta?.model
		? getModelDisplayName(modelsCatalog, requested)
		: "";
});
const modelHoverText = $derived.by(() => {
	const model =
		message.meta?.provider && message.meta?.model
			? `${message.meta.provider}/${modelName}`
			: "";
	return hookModelSource
		? [
				model,
				m.chat_hook_model_switched({ model: hookModelSource }, { locale }),
			]
				.filter(Boolean)
				.join("\n")
		: model;
});
const hookFailed = $derived(
	turnHooks?.runs.some((run) => run.status === "failed") ?? false,
);

const requestedThinkingLevel = $derived(getRequestedThinkingLevel(turnMeta));

const requestedThinkingLevelShort = $derived(
	requestedThinkingLevel
		? formatThinkingLevelShort(requestedThinkingLevel)
		: "",
);

// Local Harness runs (Pi / Codex) mark the execution origin; cloud turns stay unlabelled.
const harness = $derived(resolveHarness(turnMeta));
const harnessLabel = $derived(
	harness === "cohub" ? "" : labelForHarness(harness),
);
const harnessTitle = $derived(
	`${harnessLabel} · ${m.runtime_local({}, { locale })}`,
);
const archiveStatus = $derived(
	harnessLabel &&
		!isStreaming &&
		(message.meta?.messageKind === "assistant_final" ||
			message.meta?.messageKind === "assistant_error")
		? message.meta?.turn?.harnessIndex
			? "ready"
			: turnMeta?.runtimeArchiveStatus
		: null,
);
const archiveLabel = $derived(
	archiveStatus === "ready"
		? m.runtime_archive_ready({}, { locale })
		: archiveStatus === "pending"
			? m.runtime_archive_pending({}, { locale })
			: archiveStatus === "failed"
				? m.runtime_archive_failed({}, { locale })
				: "",
);
const archiveFailedHint = $derived(
	archiveStatus === "failed"
		? m.runtime_archive_failed_hint({}, { locale })
		: "",
);

const footerStats = $derived.by(() => {
	if (message.meta?.turn) return readTurnStats(message.meta.turn);
	const receipt = requestMetricSchema.safeParse(message.meta?.llmTiming);
	const stats = readTurnStats({
		status: "completed",
		totalUsage: message.meta?.usage,
		durationMs: message.meta?.durationMs,
		meta: {
			metrics: {
				version: 1,
				tools: collectToolMetrics([message.content]),
				...(receipt.success
					? {
							requests: {
								[receipt.data.id]: { ...receipt.data, omitted: false },
							},
						}
					: {}),
			},
		},
	});
	return { ...stats, turns: 0 };
});
const turnMetrics = $derived(
	message.meta?.turn ? readTurnMetrics(message.meta.turn.meta) : null,
);
const footerRequests = $derived.by(() => {
	if (message.meta?.turn) return Object.values(turnMetrics?.requests ?? {});
	const receipt = requestMetricSchema.safeParse(message.meta?.llmTiming);
	return receipt.success ? [receipt.data] : [];
});
const footerGenerations = $derived(
	Object.values(turnMetrics?.generations ?? {}),
);
const footerTimeline = $derived(
	turnMetrics
		? buildTurnTimeline(
				footerRequests,
				turnMetrics.tools?.intervals ?? [],
				locale,
				footerGenerations,
			)
		: null,
);
const hasDuration = $derived.by(() => {
	const durationMs = message.meta?.durationMs;
	return (
		message.role === "assistant" &&
		message.meta?.streaming !== true &&
		isDisplayableDurationMs(durationMs)
	);
});

const durationDisplay = $derived(
	hasDuration ? formatDurationMs(message.meta?.durationMs ?? 0, locale) : "",
);

const durationDetailText = $derived.by(() => {
	const durationMs = message.meta?.durationMs;
	if (!hasDuration || typeof durationMs !== "number") return "";
	return formatDurationDetail(
		durationMs,
		m.chat_duration({}, { locale }),
		locale,
	);
});

const hasUsage = $derived.by(() => {
	const u = message.meta?.usage;
	if (!u) return false;
	return Boolean(
		u.contextTokens != null ||
			u.input ||
			u.output ||
			u.cacheRead ||
			u.cacheWrite ||
			u.totalTokens ||
			u.cost?.input ||
			u.cost?.output ||
			u.cost?.cacheRead ||
			u.cost?.cacheWrite ||
			u.cost?.total,
	);
});

const tokenDisplay = $derived.by(() => {
	const u = message.meta?.usage;
	if (!u) return "";
	if (u.contextTokens != null) {
		const used = formatTokenCount(u.contextTokens);
		const counts = u.contextWindow
			? `${used} / ${formatTokenCount(u.contextWindow)}`
			: used;
		return `${m.stats_context_usage({}, { locale })} ${counts}`;
	}
	// Cost stays in hover detail only; outer bar keeps the existing token-first layout.
	const breakdown = formatUsageBreakdown(u, locale);
	if (breakdown) return breakdown;
	if (u.totalTokens)
		return m.chat_tokens(
			{ count: formatTokenCount(u.totalTokens) },
			{ locale },
		);
	if (u.cacheRead)
		return m.chat_cache({ count: formatTokenCount(u.cacheRead) }, { locale });
	if (u.cacheWrite)
		return m.chat_cache_write(
			{ count: formatTokenCount(u.cacheWrite) },
			{ locale },
		);
	const costTotal = getUsageCostTotal(u);
	if (costTotal == null) return "";
	const cost = formatUsageCost(costTotal, locale);
	return markEstimatedCost(cost, estimatedCost);
});

const modelContextWindow = $derived.by(() => {
	const contextWindow =
		message.meta?.usage?.contextWindow ??
		(message.meta?.contextWindow as number | null | undefined) ??
		modelMatch?.model?.contextWindow;
	return typeof contextWindow === "number" && contextWindow > 0
		? contextWindow
		: null;
});

const inputContextPercent = $derived(
	harness === "codex" && message.meta?.usage?.contextTokens == null
		? null
		: getContextUsagePercent(message.meta?.usage, modelContextWindow),
);

const statsTurnMeta = $derived(
	turnMeta ?? asRecord(message.meta?.parentTurnMeta),
);
const sourceHarness = $derived(resolveHarness(statsTurnMeta));
const estimatedCost = $derived(sourceHarness !== "cohub");
const tokenDetailText = $derived(
	formatUsageDetail(message.meta?.usage, locale, estimatedCost),
);

const statsIdentity = $derived.by((): StatsIdentity | null => {
	const model = message.meta?.model?.trim();
	if (!model) return null;
	const provider = message.meta?.provider?.trim() ?? "";
	const requested =
		typeof statsTurnMeta?.model === "string" ? statsTurnMeta.model.trim() : "";
	const effectiveThinking = statsTurnMeta?.effectiveThinkingLevel;
	const thinking = isModelThinkingLevel(effectiveThinking)
		? effectiveThinking
		: getRequestedThinkingLevel(statsTurnMeta);
	const serviceTier =
		typeof statsTurnMeta?.effectiveServiceTier === "string"
			? statsTurnMeta.effectiveServiceTier
			: getRequestedServiceTier(statsTurnMeta);
	const details: string[] = [];
	if (modelName !== model) details.push(model);
	if (requested && requested !== model)
		details.push(
			requested === LOCAL_DEFAULT_MODEL_ID
				? m.stats_model_default({}, { locale })
				: m.stats_model_requested(
						{
							model: getModelDisplayName(modelsCatalog, {
								provider:
									typeof statsTurnMeta?.provider === "string"
										? statsTurnMeta.provider
										: provider,
								model: requested,
							}),
						},
						{ locale },
					),
		);
	if (thinking) details.push(formatThinkingLevelFull(thinking));
	if (isFastServiceTier(modelMatch ?? undefined, serviceTier))
		details.push(m.model_selector_fast({}, { locale }));
	if (archiveLabel) details.push(archiveLabel);
	if (turnMeta?.paidBySpaceWallet === true)
		details.push(m.stats_paid_by_space_wallet({}, { locale }));
	return {
		name: modelName,
		title: provider ? `${provider}/${model}` : model,
		harness:
			sourceHarness === "cohub"
				? null
				: {
						kind: sourceHarness,
						label: `${labelForHarness(sourceHarness)} · ${m.runtime_local({}, { locale })}`,
					},
		details,
	};
});

const statsContext = $derived.by((): StatsContext | null => {
	const usage = message.meta?.usage;
	const tokens =
		usage?.contextTokens ??
		(sourceHarness === "codex" ? 0 : getDisplayInputTokens(usage));
	return tokens > 0 ? { tokens, window: modelContextWindow } : null;
});

const statsModelName = (provider: string, model: string) =>
	getModelDisplayName(modelsCatalog, { provider, model });

function getTokenDisplayClass(percent: number | null) {
	const base = "tabular-nums shrink-0 cursor-default transition-colors";
	if (percent === null || percent < 60)
		return `${base} text-text-placeholder/65`;
	if (percent < 85) return `${base} text-warning-soft/85`;
	return `${base} text-error-soft/90`;
}

let bubble = $state<HTMLDivElement>();
let bodyHeight = $state(0);
let bodyExpanded = $state(false);
const bodyCollapsible = $derived(bodyHeight > 400);

async function toggleBody() {
	bodyExpanded = !bodyExpanded;
	await tick();
	if (!bodyExpanded) bubble?.scrollIntoView({ block: "start" });
	onBodyToggle?.();
}

async function revealFocusedControl(event: FocusEvent) {
	const target = event.target as HTMLElement;
	if (!target.matches(":focus-visible")) return;
	await toggleBody();
	target.scrollIntoView({ block: "center" });
}

function handleCopy(button: HTMLButtonElement) {
	const text =
		(reply?.body ?? displayContent)
			?.flatMap((block) => {
				if (block.type === "text") return [block.text];
				if (block.type === "shell_command") return [block.rawText];
				return [];
			})
			.join("\n\n")
			.trim() || message.text;

	void copyWithFeedback(button, text);
}
</script>

{#if message.role === 'system' && message.content?.some(b => b.type === 'thinking')}
  <MessageContentFlow
    content={message.content ?? []}
    {thinkingExpanded}
    {isStreaming}
    showToolCalls={false}
    onToggleThinking={toggleThinking}
    {onOpenFile}
    {onOpenUrl}
  />
{:else if systemPrompt}
  <div class={`min-w-0 ${messageContainerClass}`}>
    <div class={messageBubbleClass}>
      <div class="flex min-w-0 items-center gap-1.5 text-[12px] leading-5 text-text-tertiary">
        <span class="shrink-0 font-medium text-text-secondary">{m.system_prompt({}, { locale })}</span>
        {#if systemPrompt.filename}
          <span class="shrink-0" aria-hidden="true">·</span>
          <span class="min-w-0 truncate" title={systemPrompt.filename}>{systemPrompt.filename}</span>
        {/if}
      </div>
      {#if systemPrompt.text}
        <div class="mt-1">
          <MessageContentFlow
            content={[{ type: 'text', text: systemPrompt.text }]}
            thinkingExpanded={false}
            showToolCalls={false}
            onMarkdownSegmentRendered={handleMarkdownSegmentRendered}
            onMarkdownSegmentStart={handleMarkdownSegmentStart}
            {onOpenFile}
            {onOpenUrl}
          />
        </div>
      {/if}
    </div>
  </div>
{:else}
  <div class={`min-w-0 ${messageContainerClass}`}>
    <div bind:this={bubble} class={messageBubbleClass}>
      {#if reply}
        <div class="mb-1 flex min-w-0 items-center gap-1.5 text-[12px] leading-5 text-text-tertiary">
          <ArrowDownLeft class="h-3.5 w-3.5 shrink-0 text-brand/70" aria-hidden="true" />
          <RelatedSessionLink
            ref={reply.source}
            class="inline-flex min-w-0 items-center gap-1 transition-colors [&[href]]:hover:text-text-secondary"
          >
            {#snippet children({ label })}
              <span class="shrink-0 font-medium text-text-secondary">{m.reply_from({ space: reply.label || m.reply_other_space({}, { locale }) }, { locale })}</span>
              <span class="shrink-0" aria-hidden="true">·</span>
              <span class="min-w-0 truncate">{label}</span>
            {/snippet}
          </RelatedSessionLink>
          {#if replyStatusLabel}
            <span class="shrink-0 cursor-default rounded-[3px] bg-warning-soft/10 px-1.5 py-px text-[10px] font-medium leading-4 text-warning-soft/85" title={reply.statusDetail}>{replyStatusLabel}</span>
          {/if}
        </div>
        {#if reply.body.length === 0 && !replyStatusLabel}
          <p class="text-[13px] text-text-placeholder">{m.reply_empty({}, { locale })}</p>
        {/if}
      {/if}
      {#snippet messageBody()}
        {#if askAnswer}
          <AskAnswerRecord record={askAnswer} />
        {:else}
        <MessageContentFlow
          content={reply ? reply.body : displayContent?.length ? displayContent : [{ type: 'text', text: message.text }]}
          {isUserMessage}
          {thinkingExpanded}
          {isStreaming}
          {showToolCalls}
          defaultExpandToolCalls={defaultExpandToolCalls}
          onToggleThinking={toggleThinking}
          onMarkdownSegmentRendered={handleMarkdownSegmentRendered}
          onMarkdownSegmentStart={handleMarkdownSegmentStart}
          onLoadToolCalls={message.toolCallsLoader ?? undefined}
          turnId={message.meta?.turnId ?? message.meta?.turn?.id ?? null}
          harness={sourceHarness}
          onOpenFile={reply ? undefined : onOpenFile}
          {onOpenUrl}
        />
        {/if}
      {/snippet}
      {#if message.role === 'user'}
        {@const collapsed = bodyCollapsible && !bodyExpanded}
        <div
          class={collapsed ? 'max-h-[300px] overflow-clip mask-b-from-[calc(100%-64px)]' : ''}
          onfocusin={collapsed ? revealFocusedControl : undefined}
        >
          <div bind:clientHeight={bodyHeight}>
            {@render messageBody()}
          </div>
        </div>
        {#if bodyCollapsible}
          <button
            type="button"
            class="group mt-1 flex min-h-7 cursor-pointer items-center rounded-full text-[12px] font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-brand/60 touch:min-h-11 {bodyExpanded ? 'sticky bottom-1' : ''}"
            aria-expanded={bodyExpanded}
            onclick={toggleBody}
          >
            <span class="flex h-7 items-center gap-1 rounded-full px-2.5 group-hover:bg-bg-surface-hover group-hover:text-text-primary group-active:bg-bg-surface-hover {bodyExpanded ? 'bg-bg-surface ring-1 ring-inset ring-border-subtle' : ''}">
              <ChevronDown class="size-3.5 group-aria-expanded:rotate-180" aria-hidden="true" />
              {bodyExpanded ? m.common_collapse({}, { locale }) : m.chat_expand_message({}, { locale })}
            </span>
          </button>
        {/if}
      {:else}
        {@render messageBody()}
      {/if}

      {#if assistantErrorMessage}
        <div class="mt-3 rounded-lg border border-status-error/30 bg-status-error/8 px-3 py-2 text-[12px] text-status-error whitespace-pre-wrap break-words">
          <div class="font-medium">{usageLimit ? m.chat_usage_limit_header({}, { locale }) : m.chat_error_header({}, { locale })}</div>
          {#if usageLimit?.resetAt}
            <div class="mt-1">{m.chat_usage_limit_resets({ time: formatDateTime(usageLimit.resetAt, locale) }, { locale })}</div>
          {/if}
          <div class="mt-1">{assistantErrorMessage}</div>
        </div>
      {/if}
    </div>

    {@render beforeMeta?.()}

    {#if showMeta && ((message.role === 'assistant' && (message.meta?.model || hasUsage || hasDuration || timeDisplay || harnessLabel)) || (message.role === 'user' && timeDisplay))}
      <!-- Meta bar: copy | identity/model | tokens | time -->
      <div class={`${isUserMessage ? '' : '@container '}mt-1 flex items-center gap-1 px-[var(--chat-msg-inset)] text-[11px] text-text-placeholder/50 select-none`}>
        <!-- Copy button -->
        <button
          type="button"
          class="copy-feedback shrink-0 inline-flex items-center p-1 rounded cursor-pointer opacity-60 hover:opacity-100 transition-opacity"
          onclick={(e) => { e.stopPropagation(); handleCopy(e.currentTarget); }}
          data-copy-label={m.chat_copy_message({}, { locale })}
          title={m.chat_copy_message({}, { locale })}
        >
          <Copy class="w-3.5 h-3.5" />
          <Check class="w-3.5 h-3.5 text-status-running" />
        </button>

        {#if hookOriginal}
          <button
            type="button"
            class={`shrink-0 inline-flex items-center p-1 rounded cursor-pointer transition-opacity ${showSent ? 'text-brand opacity-90 hover:opacity-100' : 'opacity-60 hover:opacity-100'}`}
            onclick={(e) => { e.stopPropagation(); showSent = !showSent; }}
            aria-pressed={showSent}
            title={showSent ? m.chat_hook_show_original({}, { locale }) : m.chat_hook_show_sent({}, { locale })}
          >
            <ArrowLeftRight class="w-3.5 h-3.5" />
          </button>
        {/if}

        {#if message.meta?.messageKind === 'assistant_final' && message.meta.turn && !isStreaming}
          <TurnSpeechButton turn={message.meta.turn} />
        {/if}

        {#if canFork}
          <button
            type="button"
            class="shrink-0 inline-flex items-center p-1 rounded cursor-pointer opacity-60 hover:opacity-100 transition-opacity disabled:cursor-default disabled:opacity-50"
            onclick={(e) => { e.stopPropagation(); if (!forkDisabled) onForkTurn?.(); }}
            title={m.chat_fork_here({}, { locale })}
            disabled={forkDisabled}
          >
            {#if forking}
              <Loader2 class="w-3.5 h-3.5 animate-spin" />
            {:else}
              <GitFork class="w-3.5 h-3.5" />
            {/if}
          </button>
        {/if}

        {#if isUserMessage}
          {#if sentFrom}
            <RelatedSessionLink
              ref={sentFrom}
              class="inline-flex min-w-0 max-w-48 shrink items-center gap-1 text-text-placeholder/70 transition-colors [&[href]]:hover:text-text-secondary"
            >
              {#snippet children({ title })}
                <ArrowDownLeft class="h-3 w-3 shrink-0 text-brand/60" aria-hidden="true" />
                <span class="min-w-0 truncate font-medium"
                  >{title
                    ? m.sent_from({ title }, { locale })
                    : m.sent_from_chat({}, { locale })}</span
                >
              {/snippet}
            </RelatedSessionLink>
          {/if}
          {#if isBackgroundTaskUserMessage}
            <span class="inline-flex min-w-0 items-center gap-1.5 cursor-default text-text-placeholder/70" title={backgroundTaskDetail}>
              <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-text-placeholder/55"></span>
              <span class="min-w-0 truncate font-medium">{m.chat_bg_task_label({}, { locale })}</span>
            </span>
          {:else}
            <!-- User identity -->
            <UserIdentity
              name={userDisplayName}
              avatarUrl={message.authorProfile?.avatarUrl}
              seed={message.authorProfile?.userUuid ?? message.authorUuid}
              username={message.authorProfile?.username}
              title={userDisplayName}
              size="xxs"
              class="text-inherit"
            />
          {/if}
          {#if initiatorLabel}
            <span class="shrink-0 text-[11px] font-medium text-text-placeholder/65">{initiatorLabel}</span>
          {/if}
          {#if isCancelledBeforeDispatch}
            <span class="shrink-0 text-[11px] font-medium text-text-placeholder/65" title={cancelledByDisplay
							? m.chat_cancelled_by({ name: cancelledByDisplay }, { locale })
							: m.chat_not_sent_to_agent({}, { locale })}>{m.chat_cancelled({}, { locale })}</span>
          {/if}
          {#if isNote}
            <span class="shrink-0 text-[11px] font-medium text-text-placeholder/65" title={m.chat_note_no_reply({}, { locale })}>{m.composer_note({}, { locale })}</span>
          {/if}
        {:else if !reply}
          {#if harnessLabel || modelDisplayName}
            <span class="inline-flex min-w-0 items-center gap-1 cursor-default">
              {#if harnessLabel}
                <span class="inline-flex shrink-0 text-text-tertiary" title={harnessTitle} aria-label={harnessTitle} role="img"><HarnessIcon {harness} size={12} /></span>
              {/if}
              {#if modelDisplayName}
                <span class="min-w-0 truncate" title={modelHoverText}>{modelDisplayName}</span>
              {/if}
              {#if archiveFailedHint}
                <span class="inline-flex shrink-0 text-warning-soft/85" title={archiveFailedHint} aria-label={archiveFailedHint} role="img"><TriangleAlert size={12} /></span>
              {/if}
            </span>
          {/if}

          {#if requestedThinkingLevel}
            <span class="hidden shrink-0 text-text-placeholder/65 @sm:inline">
              {requestedThinkingLevelShort}
            </span>
          {/if}

          {#if !isStreaming && (hasUsage || hasDuration || message.meta?.turn)}
            <StatsPopover title={message.meta?.turn ? m.stats_turn({}, { locale }) : m.stats_call({}, { locale })} triggerClass="shrink-0" hint={hasUsage && estimatedCost ? tokenDetailText : undefined}>
              {#snippet trigger()}
                {#if hasUsage && tokenDisplay}<span class={getTokenDisplayClass(inputContextPercent)}>{tokenDisplay}</span>{/if}
                {#if hasDuration}<span class="shrink-0 whitespace-nowrap tabular-nums text-text-placeholder/65">{durationDisplay}</span>{/if}
                {#if !tokenDisplay && !hasDuration}<span class="text-text-placeholder/65">{m.stats_turn({}, { locale })}</span>{/if}
                {#if hookFailed}<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-soft/85" aria-hidden="true"></span>{/if}
              {/snippet}
              <StatsContent stats={footerStats} scope="turn" requests={footerRequests} generations={footerGenerations} timeline={footerTimeline} identity={statsIdentity} context={statsContext} hooks={turnHooks} hooksHref={hookLogsHref(turnHooks?.taskRunId)} modelName={statsModelName} {estimatedCost} />
            </StatsPopover>
          {:else}
            {#if hasUsage && tokenDisplay}<span class={getTokenDisplayClass(inputContextPercent)} title={tokenDetailText}>{tokenDisplay}</span>{/if}
            {#if hasDuration}<span class="shrink-0 tabular-nums text-text-placeholder/65" title={durationDetailText}>{durationDisplay}</span>{/if}
          {/if}

          {#if assistantAbortMessage}
            <span class="shrink-0 text-[11px] font-medium text-warning-soft/75" title={assistantAbortMessage}>{assistantBillingStopped ? m.chat_billing_stopped({}, { locale }) : m.chat_user_stopped({}, { locale })}</span>
          {/if}
        {/if}

        <!-- Time (always visible on the right) -->
        {#if timeDisplay}
          <time datetime={message.createdAt} class="ml-auto shrink-0 tabular-nums cursor-default" title={fullDateTime}>
            {timeDisplay}
          </time>
        {/if}
      </div>
    {/if}
  </div>
{/if}
