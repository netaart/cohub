<script lang="ts">
import type { ViewportContext } from "@cohub/protocol";
import { harnessLabel } from "@cohub/protocol/runtime";
import type {
	BillingConversionIntent,
	Connection,
	Machines,
	PromptTemplateCatalogEntry,
	SkillCatalogEntry,
	SpaceMember,
} from "@neta-art/cohub";
import { Maximize2, Mic, Minimize2, Plus, ScrollText, X } from "lucide-svelte";
import { flushSync, onDestroy, onMount, type Snippet, untrack } from "svelte";
import ComposerModeMenu from "#lib/components/composer/ComposerModeMenu.svelte";
import ComposerPicker from "#lib/components/composer/ComposerPicker.svelte";
import ComposerSubmitButton from "#lib/components/composer/ComposerSubmitButton.svelte";
import ComposerSurface from "#lib/components/composer/ComposerSurface.svelte";
import type { ComposerGeneration } from "#lib/components/composer/composer-generation.ts";
import type {
	CloudModels,
	ComposerRuntime,
} from "#lib/components/composer/runtime-picker.ts";
import MentionMenu from "#lib/components/MentionMenu.svelte";
import { mediaLightbox } from "#lib/components/media-lightbox.svelte.ts";
import SessionChatQuickActions from "#lib/components/SessionChatQuickActions.svelte";
import SlashCommandMenu from "#lib/components/SlashCommandMenu.svelte";
import UploadProgress from "#lib/components/UploadProgress.svelte";
import ViewportContextBlocks from "#lib/components/ViewportContextBlocks.svelte";
import {
	COMPOSER_ATTACHMENT_ACCEPT,
	type ComposerAttachment,
	type ComposerImageAttachment,
	createPastedTextFile,
	isLargeComposerPaste,
	MAX_COMPOSER_ATTACHMENTS,
	MAX_COMPOSER_TEXT_ATTACHMENT_BYTES,
} from "#lib/composer-attachments.ts";
import {
	COMPOSER_BOUNDS_SELECTOR,
	COMPOSER_CHROME_SELECTOR,
	type ComposerMenuPlacement,
	getBottomAnchoredScrollTop,
	getCompactComposerMaxHeight,
	getCompactComposerMinHeight,
	getExpandedComposerHeight,
	runComposerResizeTransition,
} from "#lib/composer-expansion.ts";
import {
	getComposerKeyAction,
	getMenuNavAction,
	isMobileComposerInput,
	moveMenuIndex,
} from "#lib/composer-keyboard.ts";
import {
	type ComposerMode,
	matchComposerModeCommand,
	parseComposerModeCommand,
} from "#lib/composer-mode.ts";
import {
	type ComposerSystemPromptView,
	isSystemPromptFileName,
	SYSTEM_PROMPT_ACCEPT,
} from "#lib/composer-system-prompt.ts";
import { connectionService } from "#lib/features/connections/connector-copy.ts";
import * as account from "#lib/features/settings/account-data.ts";
import type { PromptQuickAction } from "#lib/features/space/modules/prompt-template-controller.svelte.ts";
import VoiceCallBar from "#lib/features/voice-call/VoiceCallBar.svelte";
import {
	type VoiceCallError,
	VoiceCallSession,
} from "#lib/features/voice-call/voice-call.svelte.ts";
import { createGenerationEstimate } from "#lib/generation/generation-estimate.svelte.ts";
import { allowsParameterOnlyGeneration } from "#lib/generation/generation-input.ts";
import { haptic } from "#lib/haptics.ts";
import {
	canOpenHostPermissionSettings,
	openHostPermissionSettings,
} from "#lib/host-permissions.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { useShortViewport } from "#lib/layout/compact-shell.svelte.ts";
import { getCohubAppLinkKey, parseCohubAppUrls } from "#lib/mentions/app.ts";
import { resolveCohubAppLinkMentionLabels } from "#lib/mentions/app-link-resolve.ts";
import {
	buildConnectionMentionSnippet,
	matchConnectionMentions,
} from "#lib/mentions/connection.ts";
import {
	buildMachineMentionSnippet,
	matchMachineMentions,
} from "#lib/mentions/machine.ts";
import {
	buildMentionView,
	type MentionKind,
	type MentionSuggestion,
	type MentionTab,
	mentionOrder,
	nextMentionTab,
} from "#lib/mentions/mention-view.ts";
import {
	loadOfficialSpaceMention,
	peekOfficialSpaceMention,
} from "#lib/mentions/official-space.ts";
import {
	type ResourceMentionTextToken,
	replaceCohubResourceUrls,
	tokenizeResourceMentionText,
} from "#lib/mentions/resource.ts";
import type { SpaceMentionSuggestion } from "#lib/mentions/space.ts";
import {
	buildSpaceMentionMarkdown,
	parseCohubSpaceUrls,
	unresolvedCohubSessionIds,
	unresolvedCohubSpaceAddresses,
} from "#lib/mentions/space.ts";
import {
	confirmCohubSessionLinks,
	getCohubLinkMentionKey,
	knownSessionSpaceId,
	resolveCohubLinkMentionLabels,
} from "#lib/mentions/space-link-resolve.ts";
import {
	loadSpaceMentionCorpus,
	mergeSpaceMentionSuggestions,
	peekSpaceMentionCorpus,
	prewarmSpaceMentionCorpus,
	type SpaceMentionCorpus,
	searchLocalSpaceMentions,
	searchRemoteSpaceMentions,
} from "#lib/mentions/space-search.ts";
import {
	detectSpaceMentionTriggerFromText,
	SPACE_MENTION_TRIGGER_SCAN_LIMIT,
	type SpaceMentionTrigger,
	spaceMentionTriggerKey,
	type TextCaret,
} from "#lib/mentions/space-trigger.ts";
import {
	buildUserMentionSnippet,
	matchMemberMentions,
} from "#lib/mentions/user.ts";
import { m } from "#lib/paraglide/messages.js";
import { StableResults } from "#lib/search/result-frame.svelte.ts";
import {
	buildSlashCommandIndex,
	type RankedSlashCommand,
	rankSlashCommands,
} from "#lib/slash-command-rank.ts";
import { confirmSpaceAddress } from "#lib/space-address-resolver.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { billingConversion } from "#lib/stores/billing-conversion.svelte.ts";
import {
	fetchSpaceMembersWithCache,
	getCachedSpaceMembers,
} from "#lib/stores/space-profile-cache.ts";
import {
	entriesFromFiles,
	type LocalUploadEntry,
} from "#lib/upload-entries.ts";
import {
	getVoiceInputClient,
	hasUsedVoiceInput,
	prepareVoiceInput,
	rememberVoiceInputUse,
} from "#lib/voice-input.ts";

type SelectedModel = {
	provider: string;
	id: string;
	name?: string;
};

type Props = {
	value: string;
	mode?: ComposerMode;
	onmodechange?: (mode: ComposerMode) => void;
	disabled?: boolean;
	sending?: boolean;
	isRunning?: boolean;
	aborting?: boolean;
	streamError?: string;
	streamErrorHref?: string | null;
	showBillingAction?: boolean;
	billingIntent?: BillingConversionIntent | null;
	placeholder?: string;
	attachments?: ComposerAttachment[];
	viewportContexts?: ViewportContext[];
	currentModel?: SelectedModel | null;
	runtime?: ComposerRuntime;
	cloud?: Pick<CloudModels, "list" | "onOpen">;
	generation?: ComposerGeneration;
	modelOpen?: boolean;
	/** Compact thinking level suffix; null/empty hides. */
	thinkingLevelLabel?: string | null;
	/** Compact generation-policy suffix; null/empty hides (Auto). */
	generationPolicyLabel?: string | null;
	/** Offer and quota facts for the selected model, shown on the model trigger. */
	pricingMeta?: Array<{ text: string; brand?: boolean }>;
	/** Quick prompt action chips rendered above the composer surface. */
	quickActions?: PromptQuickAction[];
	onquickaction?: (action: PromptQuickAction) => void;
	promptTemplates?: PromptTemplateCatalogEntry[];
	promptTemplatesLoaded?: boolean;
	skills?: SkillCatalogEntry[];
	skillsLoaded?: boolean;
	currentSpaceId?: string | null;
	sessionId?: string | null;
	mobileAutoFocusOnMount?: boolean;
	onsubmit: () => void;
	onabort?: () => void;
	onpickattachment?: (
		files: FileList | File[] | LocalUploadEntry[] | null,
	) => void;
	onremoveattachment?: (id: string) => void;
	onremoveviewport?: (id: string) => void;
	header?: Snippet;
	headerHasDraft?: boolean;
	embedded?: boolean;
	systemPrompt?: ComposerSystemPromptView | null;
	onpicksystemprompt?: (file: File) => void;
	ondiscardsystemprompt?: () => void;
	onuseassystemprompt?: (attachmentId: string) => void;
};

let {
	value = $bindable(""),
	mode = "agent",
	onmodechange,
	disabled = false,
	sending = false,
	isRunning = false,
	aborting = false,
	streamError = "",
	streamErrorHref = null,
	showBillingAction = false,
	billingIntent = null,
	placeholder = "",
	attachments = [],
	viewportContexts = [],
	currentModel = null,
	runtime,
	cloud,
	generation,
	modelOpen = $bindable(false),
	thinkingLevelLabel = null,
	generationPolicyLabel = null,
	pricingMeta = [],
	quickActions = [],
	onquickaction,
	promptTemplates = [],
	promptTemplatesLoaded = true,
	skills = [],
	skillsLoaded = true,
	currentSpaceId = null,
	sessionId = null,
	mobileAutoFocusOnMount = false,
	onsubmit,
	onabort,
	onpickattachment,
	onremoveattachment,
	onremoveviewport,
	header,
	headerHasDraft = false,
	embedded = false,
	systemPrompt = null,
	onpicksystemprompt,
	ondiscardsystemprompt,
	onuseassystemprompt,
}: Props = $props();

const locale = $derived(getLocale());
const composerPlaceholder = $derived(
	placeholder || m.composer_placeholder({}, { locale }),
);
const modeLabels = $derived<Record<ComposerMode, string>>({
	agent: m.composer_agent({}, { locale }),
	chat: m.composer_chat({}, { locale }),
	generate: m.composer_generate({}, { locale }),
	note: m.composer_note({}, { locale }),
});
const modeLabel = (item: ComposerMode) => modeLabels[item];

let rootEl = $state<HTMLDivElement | null>(null);
let surfaceEl = $state<HTMLElement | null>(null);
let submission = $state(0);
let textareaEl = $state<HTMLTextAreaElement | null>(null);
let mentionMirrorEl = $state<HTMLDivElement | null>(null);
let fileInputEl = $state<HTMLInputElement | null>(null);
let systemPromptInputEl = $state<HTMLInputElement | null>(null);
let showPromptSuggestions = $state(false);
let selectedPromptIndex = $state(0);
let showSpaceMentions = $state(false);
let selectedSpaceMentionIndex = $state(0);
let selectedSpaceMentionId = $state<string | null>(null);
let spaceMentionCorpus = $state.raw<SpaceMentionCorpus | null>(null);
let remoteSpaceMentionResult = $state.raw<{
	key: string;
	items: SpaceMentionSuggestion[];
} | null>(null);
let spaceMentionFallbackKey = $state<string | null>(null);
let spaceMentionGraceTimer: number | null = null;
let queuedMentionAccept = $state<string | null>(null);
const mentionResults = new StableResults<MentionSuggestion>(
	(item) => `${item.type}:${item.id}`,
);
let officialSpaceMention = $state<SpaceMentionSuggestion | null>(null);
let mentionMembers = $state<SpaceMember[]>([]);
let mentionMembersReady = $state(false);
let mentionConnections = $state.raw<readonly Connection[]>([]);
let mentionMachines = $state.raw<Machines | null>(null);
let spaceMentionHoldExpired = $state(false);
let spaceMentionHoldTimer: number | null = null;
let spaceMentionRemoteError = $state<string | null>(null);
let spaceMentionSearchToken = 0;
let activeSpaceMentionSearchKey: string | null = null;
let spaceMentionRemoteController: AbortController | null = null;
let spaceMentionDebounceTimer: number | null = null;
let pastedSpaceResolveController: AbortController | null = null;
let pastedAppResolveController: AbortController | null = null;
let spaceMentionTrigger = $state<SpaceMentionTrigger | null>(null);
/** Dismissed trigger key; stays closed until the active @token changes. */
let dismissedSpaceMentionKey: string | null = null;
let mentionTab = $state<MentionTab>("all");
let mentionTabTriggerKey: string | null = null;
/** Reactive caret — never read DOM selection inside effects. */
let caret = $state<TextCaret>({ start: 0, end: 0 });
let caretSyncFrame: number | null = null;
let blurCloseTimer: number | null = null;
let selectionChangeBound = false;
let isComposerExpanded = $state(false);
let hasTextareaOverflow = $state(false);
const slashMenuPlacement = $derived<ComposerMenuPlacement>(
	isComposerExpanded ? "inside-bottom" : "above",
);
const mentionMenuPlacement = $derived<ComposerMenuPlacement>(
	isComposerExpanded ? "inside-top" : "above",
);
let selectedModeSuggestionIndex = $state(0);
let dismissedModeSuggestionDraft = $state<string | null>(null);
type VoiceSegment = { text: string; partial: string; done: boolean };
let voiceState = $state<"idle" | "starting" | "listening">("idle");
let voiceEpoch = 0;
let voiceSegments: VoiceSegment[] = [];
let voiceLatest: VoiceSegment | null = null;
let voicePrefix = "";
let voiceSuffix = "";
let voiceDraft = "";
let voiceButtonEl = $state<HTMLButtonElement | null>(null);
let voiceError = $state<string | null>(null);
let voiceDenied = $state(false);
let voiceCall = $state<VoiceCallSession | null>(null);
let voiceCallOrb = $state<HTMLElement | null>(null);
let voiceCallArmed = $state(false);
let voiceCallHoldTimer: number | null = null;
let swallowVoiceClick = false;
const composerInsertRanges = new Map<
	string,
	{ start: number; end: number; text: string }
>();
const SLASH_COMMAND_SCAN_LIMIT = 160;
const SLASH_COMMAND_QUERY_LIMIT = 80;
const COMPOSER_MENTION_MIRROR_TEXT_LIMIT = 50_000;
const BLUR_MENU_CLOSE_MS = 120;
const LOCAL_MENTION_SEARCH_RETRY_MS = 80;
const LOCAL_MENTION_HOLD_MS = 150;
const REMOTE_MENTION_GRACE_MS = 500;

let isTextareaFocused = $state(false);
let resizeFrame: number | null = null;
let textareaHeight = 0;

const hasDraft = $derived(
	hasVisibleDraftText(value) ||
		attachments.length > 0 ||
		headerHasDraft ||
		(mode === "generate" &&
			generation &&
			allowsParameterOnlyGeneration(generation.model, generation.parameters)),
);
const showAbort = $derived(Boolean(isRunning && !hasDraft));

const generationEstimate = createGenerationEstimate(() => {
	const model = generation?.model;
	if (mode !== "generate" || !generation || !model || !currentSpaceId)
		return null;
	// Only audio models price by text; skipping it elsewhere keeps typing from re-pricing.
	const text = model.category === "audio" ? value.trim() : "";
	const parameters = Object.fromEntries(
		Object.entries(generation.parameters).filter(
			([, parameter]) => parameter !== undefined,
		),
	);
	return {
		spaceId: currentSpaceId,
		model: model.model,
		content: [
			...(text ? [{ type: "text" as const, text }] : []),
			...attachments
				.filter(isComposerImageAttachment)
				.map(() => ({ type: "image" as const })),
			...(generation.media ?? []),
		],
		...(Object.keys(parameters).length > 0 ? { parameters } : {}),
		...(generation.count > 1 ? { count: generation.count } : {}),
	};
});
const submitDisabled = $derived(
	disabled || sending || (!hasDraft && !showAbort),
);
const modelControlLabel = $derived(
	currentModel?.name ?? currentModel?.id ?? m.composer_model({}, { locale }),
);
const modelControlAriaLabel = $derived(
	[
		m.composer_model_label({ model: modelControlLabel }, { locale }),
		...pricingMeta.map((item) => item.text),
		thinkingLevelLabel
			? m.composer_thinking_label({ level: thinkingLevelLabel }, { locale })
			: null,
		generationPolicyLabel
			? m.composer_generation_label(
					{ policy: generationPolicyLabel },
					{ locale },
				)
			: null,
	]
		.filter(Boolean)
		.join(", "),
);

function isComposerImageAttachment(
	attachment: ComposerAttachment,
): attachment is ComposerImageAttachment {
	return attachment.kind === "image";
}

function openComposerImagePreview(attachment: ComposerImageAttachment) {
	const imageAttachments = attachments.filter(isComposerImageAttachment);
	const index = Math.max(0, imageAttachments.indexOf(attachment));
	mediaLightbox.show(
		imageAttachments.map((item) => ({
			src: item.previewUrl,
			type: "image" as const,
			alt: item.name,
			filename: item.name,
		})),
		index,
	);
}

function hasVisibleDraftText(text: string) {
	return /\S/.test(text);
}

function getSlashCommandToken(text: string): { query: string } | null {
	const scanned = text.slice(0, SLASH_COMMAND_SCAN_LIMIT + 1);
	const firstNonWhitespace = scanned.search(/\S/);
	if (firstNonWhitespace === -1 || scanned[firstNonWhitespace] !== "/") {
		return null;
	}

	const afterSlash = scanned.slice(firstNonWhitespace + 1);
	const terminatorIndex = afterSlash.search(/\s/);
	if (terminatorIndex !== -1) return null;
	const query = afterSlash;

	if (query.length > SLASH_COMMAND_QUERY_LIMIT) return null;
	if (text.length > scanned.length) return null;
	return { query };
}

const slashCommandToken = $derived.by(() =>
	mode === "note" ? null : getSlashCommandToken(value),
);

const slashCommandIndex = $derived(
	buildSlashCommandIndex({
		prompts: promptTemplates,
		skills,
		harnessCommands: mode === "agent" ? (runtime?.commands ?? []) : [],
		harnessLabel:
			runtime && runtime.harness !== "cohub"
				? harnessLabel(runtime.harness)
				: "",
	}),
);

const slashCommandResults = $derived(
	slashCommandToken
		? rankSlashCommands(slashCommandIndex, slashCommandToken.query)
		: [],
);

const modeSuggestions = $derived(
	onmodechange ? (matchComposerModeCommand(value, modeLabels) ?? []) : [],
);
const showModeSuggestions = $derived(
	modeSuggestions.length > 0 &&
		isTextareaFocused &&
		!disabled &&
		!sending &&
		dismissedModeSuggestionDraft !== value,
);

const slashCommandQuery = $derived(slashCommandToken?.query ?? "");
const slashCommandActive = $derived(slashCommandToken !== null);
const slashCommandLoading = $derived(
	slashCommandActive && (!promptTemplatesLoaded || !skillsLoaded),
);

const localSpaceMentionItems = $derived(
	spaceMentionCorpus && spaceMentionTrigger
		? searchLocalSpaceMentions(
				spaceMentionCorpus,
				spaceMentionTrigger.query,
				currentSpaceId,
			)
		: [],
);
const spaceMentionKey = $derived(
	spaceMentionTrigger
		? mentionSearchKey(spaceMentionTrigger, currentSpaceId)
		: null,
);
const spaceMentionTyped = $derived(
	(spaceMentionTrigger?.query.trim().length ?? 0) >= 2,
);
const spaceMentionRemoteLanded = $derived(
	remoteSpaceMentionResult?.key === spaceMentionKey,
);
const spaceMentionLocalReady = $derived(
	Boolean(spaceMentionCorpus?.loaded) ||
		localSpaceMentionItems.length > 0 ||
		spaceMentionHoldExpired,
);
const spaceMentionItems = $derived(
	mergeSpaceMentionSuggestions({
		local: spaceMentionLocalReady ? localSpaceMentionItems : null,
		remote: spaceMentionRemoteLanded
			? (remoteSpaceMentionResult?.items ?? null)
			: null,
		fallback: spaceMentionFallbackKey === spaceMentionKey,
		official: officialSpaceMention,
		query: spaceMentionTrigger?.query ?? "",
		currentSpaceId,
		limit: 50,
	}),
);
const peopleMentionItems = $derived(
	spaceMentionTrigger
		? matchMemberMentions(
				mentionMembers,
				spaceMentionTrigger.query,
				authStore.userUuid,
			)
		: [],
);
const connectionMentionItems = $derived(
	spaceMentionTrigger
		? matchConnectionMentions(
				mentionConnections,
				spaceMentionTrigger.query,
				(connection) => connectionService(connection, locale),
			)
		: [],
);
const machineMentionItems = $derived(
	spaceMentionTrigger
		? matchMachineMentions(
				mentionMachines,
				spaceMentionTrigger.query,
				authStore.profile?.username ?? null,
			)
		: [],
);
const mentionKindOrder = $derived(mentionOrder(mode));
const mentionFrameKey = $derived(
	spaceMentionKey ? `${mentionKindOrder.join()}|${spaceMentionKey}` : null,
);
$effect.pre(() => {
	if (!mentionFrameKey) {
		mentionResults.reset();
		return;
	}
	const leadReady = mentionKindOrder[0] !== "user" || mentionMembersReady;
	const byKind: Record<MentionKind, readonly MentionSuggestion[]> | null =
		spaceMentionItems && leadReady
			? {
					space: spaceMentionItems,
					connection: connectionMentionItems,
					machine: machineMentionItems,
					user: peopleMentionItems,
				}
			: null;
	mentionResults.present(
		mentionFrameKey,
		byKind && mentionKindOrder.flatMap((kind) => byKind[kind]),
	);
});
const mentionView = $derived(
	buildMentionView(
		mentionResults.items as MentionSuggestion[],
		mentionTab,
		mentionKindOrder,
	),
);
const mentionItems = $derived(mentionView.items);
const spaceMentionHolding = $derived(
	!mentionFrameKey || !mentionResults.settledFor(mentionFrameKey),
);
$effect(() => {
	if (!queuedMentionAccept || spaceMentionHolding) return;
	const key = queuedMentionAccept;
	queuedMentionAccept = null;
	const selected = mentionItems[selectedSpaceMentionIndex];
	if (key === spaceMentionKey && showSpaceMentions && selected)
		applySpaceMention(selected);
});
const spaceMentionLoading = $derived(
	spaceMentionHolding ||
		(spaceMentionTyped &&
			!spaceMentionRemoteLanded &&
			!spaceMentionRemoteError),
);
const shouldPrepareComposerMentionMirror = $derived(
	!isTextareaFocused &&
		value.length <= COMPOSER_MENTION_MIRROR_TEXT_LIMIT &&
		value.includes("@[") &&
		(value.includes("](cohub://spaces/") ||
			value.includes("](cohub://apps/") ||
			value.includes("](cohub://users/") ||
			value.includes("](cohub://connections/") ||
			value.includes("](cohub://machines/")),
);
const composerMentionTokens = $derived.by<ResourceMentionTextToken[]>(() =>
	shouldPrepareComposerMentionMirror ? tokenizeResourceMentionText(value) : [],
);
const composerHasRenderableMentions = $derived(
	composerMentionTokens.some((token) => token.type !== "text"),
);
const shouldRenderComposerMentionMirror = $derived(
	composerHasRenderableMentions,
);

function getViewportHeight(): number {
	if (typeof window === "undefined") return 800;
	return window.visualViewport?.height ?? window.innerHeight;
}

function readTextareaCaret(): TextCaret | null {
	if (!textareaEl) return null;
	return {
		start: textareaEl.selectionStart ?? 0,
		end: textareaEl.selectionEnd ?? 0,
	};
}

function setCaretState(next: TextCaret) {
	if (caret.start === next.start && caret.end === next.end) return;
	caret = next;
}

/** Sync reactive caret from the DOM. Safe to call often. */
function syncCaretFromDom() {
	const next = readTextareaCaret();
	if (!next) return;
	setCaretState(next);
}

function setTextareaSelection(start: number, end = start) {
	if (!textareaEl) return;
	textareaEl.setSelectionRange(start, end);
	setCaretState({ start, end });
}

function cancelScheduledCaretSync() {
	if (caretSyncFrame === null || typeof window === "undefined") return;
	window.cancelAnimationFrame(caretSyncFrame);
	caretSyncFrame = null;
}

/**
 * Safari often updates selectionStart one frame after input/value bind.
 * Coalesce to rAF so detection always sees the settled caret.
 */
function scheduleCaretSyncAndRefresh(options?: { forceOpen?: boolean }) {
	if (typeof window === "undefined") {
		syncCaretFromDom();
		refreshMentionState(options);
		return;
	}
	if (caretSyncFrame !== null) return;
	caretSyncFrame = window.requestAnimationFrame(() => {
		caretSyncFrame = null;
		syncCaretFromDom();
		refreshMentionState(options);
	});
}

function resizeTextarea() {
	resizeFrame = null;
	const el = textareaEl;
	if (!el) return;
	if (isComposerExpanded && !hasVisibleDraftText(value)) {
		isComposerExpanded = false;
	}
	if (isComposerExpanded) setTextareaHeight(el, measureExpandedHeight(el));
	else fitCompactTextarea(el);
	syncMentionMirrorScroll();
}

function setTextareaHeight(el: HTMLTextAreaElement, height: number) {
	if (height === textareaHeight) return;
	textareaHeight = height;
	el.style.height = `${height}px`;
}

function measureExpandedHeight(el: HTMLTextAreaElement): number {
	const bounds = el.closest<HTMLElement>(COMPOSER_BOUNDS_SELECTOR);
	const chrome = el.closest<HTMLElement>(COMPOSER_CHROME_SELECTOR) ?? rootEl;
	const viewportHeight = getViewportHeight();
	return getExpandedComposerHeight({
		boundsHeight: bounds?.clientHeight ?? viewportHeight,
		viewportHeight,
		chromeHeight: chrome?.offsetHeight ?? el.offsetHeight,
		inputHeight: el.offsetHeight,
		mobile: isMobileComposerInput(),
	});
}

function fitCompactTextarea(el: HTMLTextAreaElement) {
	const viewportHeight = getViewportHeight();
	const min = getCompactComposerMinHeight(viewportHeight);
	const max = getCompactComposerMaxHeight(
		viewportHeight,
		isMobileComposerInput(),
	);
	// Only a draft that fits the box may have shrunk and needs the 1px measurement.
	let contentHeight = el.scrollHeight;
	const restore =
		contentHeight <= el.clientHeight
			? { selection: readTextareaCaret(), scrollTop: el.scrollTop }
			: null;
	if (restore) {
		// 1px (not 0): still allows shrink measurement, less likely to clobber Safari selection.
		el.style.height = "1px";
		textareaHeight = 1;
		contentHeight = el.scrollHeight;
	}
	setTextareaHeight(el, Math.min(Math.max(contentHeight, min), max));
	hasTextareaOverflow = contentHeight > textareaHeight + 1;
	if (!restore) return;
	if (restore.selection) {
		const maxPos = el.value.length;
		const start = Math.min(restore.selection.start, maxPos);
		const end = Math.min(restore.selection.end, maxPos);
		if (el.selectionStart !== start || el.selectionEnd !== end) {
			el.setSelectionRange(start, end);
		}
		setCaretState({ start, end });
	}
	el.scrollTop = restore.scrollTop;
}

function scheduleResizeTextarea() {
	if (typeof window === "undefined") {
		resizeTextarea();
		return;
	}
	if (resizeFrame !== null) return;
	resizeFrame = window.requestAnimationFrame(resizeTextarea);
}

function cancelScheduledResize() {
	if (resizeFrame === null || typeof window === "undefined") return;
	window.cancelAnimationFrame(resizeFrame);
	resizeFrame = null;
}

function syncMentionMirrorScroll() {
	if (!textareaEl || !mentionMirrorEl) return;
	mentionMirrorEl.scrollTop = textareaEl.scrollTop;
	mentionMirrorEl.scrollLeft = textareaEl.scrollLeft;
}

function setComposerExpanded(expanded: boolean) {
	const el = textareaEl;
	if (expanded === isComposerExpanded || !el) return;
	runComposerResizeTransition(surfaceEl, () => {
		const { scrollTop, clientHeight: fromHeight } = el;
		isComposerExpanded = expanded;
		flushSync();
		cancelScheduledResize();
		resizeTextarea();
		el.scrollTop = getBottomAnchoredScrollTop({
			scrollTop,
			scrollHeight: el.scrollHeight,
			fromHeight,
			toHeight: el.clientHeight,
		});
		syncMentionMirrorScroll();
	});
}

function collapseComposer() {
	if (!isComposerExpanded) return;
	isComposerExpanded = false;
	scheduleResizeTextarea();
}

function toggleComposerExpansion() {
	setComposerExpanded(!isComposerExpanded);
}

function submitDraft() {
	if (submitDisabled || !hasDraft) return;
	const commandMode = onmodechange
		? parseComposerModeCommand(value, modeLabels)
		: null;
	if (commandMode) {
		applyComposerModeCommand(commandMode);
		return;
	}
	closeVoiceInput();
	submission++;
	onsubmit();
	// Keep typing on desktop; dismiss the keyboard on mobile.
	if (isMobileComposerInput()) textareaEl?.blur();
	else textareaEl?.focus({ preventScroll: true });
	collapseComposer();
}

function applyComposerModeCommand(next: ComposerMode) {
	closeVoiceInput();
	value = "";
	selectedModeSuggestionIndex = 0;
	if (next !== mode) onmodechange?.(next);
	requestAnimationFrame(() => {
		textareaEl?.focus();
		setTextareaSelection(0);
		resizeTextarea();
		refreshMentionState();
	});
}

function renderVoiceText() {
	if (value !== voiceDraft) {
		closeVoiceInput();
		return;
	}
	const text = voiceSegments
		.map((segment) => segment.text + segment.partial)
		.join("");
	value = voicePrefix + text + voiceSuffix;
	voiceDraft = value;
	requestAnimationFrame(() => {
		setTextareaSelection(voicePrefix.length + text.length);
		resizeTextarea();
		refreshMentionState();
	});
}

$effect(() => {
	void sessionId;
	untrack(() => {
		closeVoiceInput();
		voiceCall?.end();
	});
});

onDestroy(() => voiceCall?.end());

async function startVoiceInput() {
	if (disabled || sending || voiceState !== "idle") return;
	const client = getVoiceInputClient();
	const continuing = voiceSegments.length > 0 && value === voiceDraft;
	if (!continuing) {
		closeVoiceInput();
		client.cancel();
		syncCaretFromDom();
		voicePrefix = value.slice(0, caret.start);
		voiceSuffix = value.slice(caret.end);
		voiceDraft = value;
	}
	const epoch = voiceEpoch;
	const segment: VoiceSegment = { text: "", partial: "", done: false };
	voiceSegments.push(segment);
	voiceLatest = segment;
	const live = () => epoch === voiceEpoch;
	const latest = () => live() && voiceLatest === segment;
	voiceError = null;
	voiceDenied = false;
	voiceState = "starting";
	try {
		await client.start({
			onListening: () => {
				rememberVoiceInputUse();
				if (latest() && voiceState === "starting") voiceState = "listening";
			},
			onLevel: (level) => {
				if (latest() && voiceState === "listening") setVoiceLevel(level);
			},
			onPartial: (text) => {
				if (!live()) return;
				segment.partial = text;
				renderVoiceText();
			},
			onFinal: (text) => {
				if (!live()) return;
				segment.text += text;
				segment.partial = "";
				renderVoiceText();
			},
			onError: (message) => {
				if (live()) voiceError = message;
			},
			onDone: () => {
				if (live()) finishVoiceSegment(segment);
			},
		});
	} catch (error) {
		if (!live()) return;
		voiceDenied =
			error instanceof DOMException && error.name === "NotAllowedError";
		voiceError = voiceDenied
			? m.permission_microphone_denied({}, { locale })
			: error instanceof Error
				? error.message
				: "Voice input failed";
		finishVoiceSegment(segment);
	}
}

function finishVoiceSegment(segment: VoiceSegment) {
	segment.done = true;
	if (voiceLatest === segment) stopVoiceIndicator();
	if (voiceSegments.every((item) => item.done)) voiceSegments = [];
}

function toggleVoiceInput() {
	if (voiceState === "idle") {
		void startVoiceInput();
		return;
	}
	stopVoiceIndicator();
	getVoiceInputClient().stop();
}

function prewarmVoiceInput() {
	if (!disabled && voiceState === "idle") prepareVoiceInput();
}

function setVoiceLevel(level: number) {
	voiceButtonEl?.style.setProperty(
		"--voice-level",
		Math.min(1, Math.sqrt(level) * 2.5).toFixed(3),
	);
}

function stopVoiceIndicator() {
	voiceLatest = null;
	voiceState = "idle";
	setVoiceLevel(0);
}

const VOICE_CALL_HOLD_MS = 600;

function armVoiceCall(event: PointerEvent) {
	prewarmVoiceInput();
	cancelVoiceCallHold();
	if (event.button !== 0 || !sessionId || !currentSpaceId || voiceCall) return;
	if (disabled || voiceState !== "idle") return;
	voiceCallHoldTimer = window.setTimeout(() => {
		voiceCallHoldTimer = null;
		voiceCallArmed = true;
		haptic("confirm");
	}, VOICE_CALL_HOLD_MS);
}

function cancelVoiceCallHold() {
	if (voiceCallHoldTimer != null) window.clearTimeout(voiceCallHoldTimer);
	voiceCallHoldTimer = null;
	voiceCallArmed = false;
}

function releaseVoiceCallHold() {
	const armed = voiceCallArmed;
	cancelVoiceCallHold();
	if (!armed) return;
	swallowVoiceClick = true;
	window.setTimeout(() => {
		swallowVoiceClick = false;
	}, 400);
	startVoiceCall();
}

function handleVoiceButtonClick() {
	if (swallowVoiceClick) {
		swallowVoiceClick = false;
		return;
	}
	toggleVoiceInput();
}

function startVoiceCall() {
	if (!sessionId || !currentSpaceId || voiceCall) return;
	closeVoiceInput();
	voiceError = null;
	voiceDenied = false;
	try {
		const call: VoiceCallSession = new VoiceCallSession({
			spaceId: currentSpaceId,
			sessionId,
			onLevel: (level) =>
				voiceCallOrb?.style.setProperty(
					"--voice-level",
					Math.min(1, Math.sqrt(level) * 2.5).toFixed(3),
				),
			onEnded: (error) => {
				if (voiceCall === call) voiceCall = null;
				if (!error) return;
				voiceDenied = error.code === "microphone_denied";
				voiceError = voiceCallErrorMessage(error);
			},
		});
		voiceCall = call;
	} catch {
		voiceError = m.voice_call_error_unavailable({}, { locale });
	}
}

function voiceCallErrorMessage(error: VoiceCallError) {
	switch (error.code) {
		case "microphone_denied":
			return m.permission_microphone_denied({}, { locale });
		case "unauthorized":
			return m.voice_call_error_unauthorized({}, { locale });
		case "forbidden":
		case "not_found":
			return m.voice_call_error_forbidden({}, { locale });
		case "time_limit":
			return m.voice_call_error_time_limit({}, { locale });
		case "idle":
			return m.voice_call_error_idle({}, { locale });
		case "replaced":
			return m.voice_call_error_replaced({}, { locale });
		default:
			return m.voice_call_error_unavailable({}, { locale });
	}
}

function closeVoiceInput() {
	if (voiceSegments.length === 0) return;
	voiceEpoch += 1;
	voiceSegments = [];
	stopVoiceIndicator();
	getVoiceInputClient().cancel();
}

function applyPromptTemplate(item: RankedSlashCommand) {
	const trimmedStart = value.trimStart();
	const leadingWhitespace = value.slice(0, value.length - trimmedStart.length);
	const firstSpace = trimmedStart.indexOf(" ");
	const suffix = firstSpace === -1 ? "" : trimmedStart.slice(firstSpace);
	const command =
		item.kind === "harness" && item.insert
			? item.insert
			: item.kind === "skill"
				? `/skill:${item.name}`
				: `/${item.name}`;
	value = `${leadingWhitespace}${command}${suffix || " "}`;
	showPromptSuggestions = false;
	selectedPromptIndex = 0;
	dismissedSpaceMentionKey = null;
	requestAnimationFrame(() => {
		textareaEl?.focus();
		setTextareaSelection(value.length);
		resizeTextarea();
		refreshMentionState();
	});
}

function detectSpaceMentionTrigger() {
	return detectSpaceMentionTriggerFromText(value, caret, {
		scanLimit: SPACE_MENTION_TRIGGER_SCAN_LIMIT,
	});
}

/**
 * Single entry for mention open/search state.
 * - `trigger` is derived from reactive caret + value
 * - `open` can be dismissed without losing trigger identity
 * - never force-open a dismissed key until the @token changes
 */
function sameSpaceMentionTrigger(
	a: SpaceMentionTrigger | null,
	b: SpaceMentionTrigger | null,
) {
	if (a === b) return true;
	if (!a || !b) return false;
	return a.start === b.start && a.end === b.end && a.query === b.query;
}

function refreshMentionState(options?: { forceOpen?: boolean }) {
	const trigger = detectSpaceMentionTrigger();
	if (!sameSpaceMentionTrigger(spaceMentionTrigger, trigger)) {
		spaceMentionTrigger = trigger;
	}
	const activeTrigger = trigger && !slashCommandActive ? trigger : null;

	if (!activeTrigger) {
		dismissedSpaceMentionKey = null;
		mentionTabTriggerKey = null;
		if (showSpaceMentions) showSpaceMentions = false;
		scheduleSpaceMentionSearch(null);
		return;
	}

	const key = spaceMentionTriggerKey(activeTrigger);
	if (options?.forceOpen) dismissedSpaceMentionKey = null;
	if (mentionTabTriggerKey !== key) {
		mentionTabTriggerKey = key;
		if (mentionTab !== "all") selectMentionTab("all");
	}

	const shouldOpen = isTextareaFocused && dismissedSpaceMentionKey !== key;
	if (showSpaceMentions !== shouldOpen) showSpaceMentions = shouldOpen;
	scheduleSpaceMentionSearch(activeTrigger);
}

function dismissSpaceMentions() {
	if (spaceMentionTrigger) {
		dismissedSpaceMentionKey = spaceMentionTriggerKey(spaceMentionTrigger);
	}
	showSpaceMentions = false;
}

function handleComposerInput() {
	dismissedModeSuggestionDraft = null;
	scheduleResizeTextarea();
	// Input path: wait a frame so Safari caret is settled before detect.
	scheduleCaretSyncAndRefresh();
}

function handleComposerSelect() {
	// Coalesce with input/selectionchange in the same frame.
	scheduleCaretSyncAndRefresh();
}

function handleComposerClick() {
	scheduleCaretSyncAndRefresh();
}

function handleComposerKeyup(event: KeyboardEvent) {
	// Navigation keys move caret without changing value; rAF-merge held-key repeats.
	if (
		event.key === "ArrowLeft" ||
		event.key === "ArrowRight" ||
		event.key === "ArrowUp" ||
		event.key === "ArrowDown" ||
		event.key === "Home" ||
		event.key === "End" ||
		event.key === "PageUp" ||
		event.key === "PageDown"
	) {
		scheduleCaretSyncAndRefresh();
		return;
	}
	// IME composition end / process keys can leave caret lagging on Safari.
	if (event.key === "Process" || event.isComposing) return;
	scheduleCaretSyncAndRefresh();
}

function handleComposerCompositionEnd() {
	scheduleCaretSyncAndRefresh();
}

function bindSelectionChangeListener() {
	if (selectionChangeBound || typeof document === "undefined") return;
	document.addEventListener("selectionchange", handleDocumentSelectionChange);
	selectionChangeBound = true;
}

function unbindSelectionChangeListener() {
	if (!selectionChangeBound || typeof document === "undefined") return;
	document.removeEventListener(
		"selectionchange",
		handleDocumentSelectionChange,
	);
	selectionChangeBound = false;
}

function handleComposerFocus() {
	if (blurCloseTimer != null) {
		window.clearTimeout(blurCloseTimer);
		blurCloseTimer = null;
	}
	isTextareaFocused = true;
	bindSelectionChangeListener();
	syncCaretFromDom();
	refreshMentionState();
	prewarmSpaceMentionCorpus(authStore.userUuid);
	if (authStore.userUuid) {
		void account.connections.load();
		void account.machines.load();
	}
	if (hasUsedVoiceInput()) prewarmVoiceInput();
	if (
		slashCommandActive &&
		(slashCommandResults.length > 0 || slashCommandLoading)
	) {
		showPromptSuggestions = true;
	}
}

function handleComposerBlur() {
	isTextareaFocused = false;
	unbindSelectionChangeListener();
	if (blurCloseTimer != null) window.clearTimeout(blurCloseTimer);
	blurCloseTimer = window.setTimeout(() => {
		blurCloseTimer = null;
		if (isTextareaFocused) return;
		// Close menus only — keep trigger/search so a false Safari blur can recover on refocus.
		showPromptSuggestions = false;
		showSpaceMentions = false;
	}, BLUR_MENU_CLOSE_MS);
}

function handleDocumentSelectionChange() {
	if (!isTextareaFocused || document.activeElement !== textareaEl) return;
	// selectionchange can fire in bursts; fold into the same rAF as input/caret paths.
	scheduleCaretSyncAndRefresh();
}

function abortSpaceMentionSearch() {
	spaceMentionSearchToken += 1;
	spaceMentionRemoteController?.abort();
	spaceMentionRemoteController = null;
	if (spaceMentionDebounceTimer != null) {
		window.clearTimeout(spaceMentionDebounceTimer);
		spaceMentionDebounceTimer = null;
	}
	if (spaceMentionGraceTimer != null) {
		window.clearTimeout(spaceMentionGraceTimer);
		spaceMentionGraceTimer = null;
	}
}

function mentionSearchKey(
	trigger: { start: number; query: string },
	spaceId: string | null,
) {
	return `${trigger.start}:${spaceId ?? ""}:${trigger.query.trim()}`;
}

function resetSpaceMentionSearch() {
	abortSpaceMentionSearch();
	activeSpaceMentionSearchKey = null;
	spaceMentionCorpus = null;
	remoteSpaceMentionResult = null;
	spaceMentionFallbackKey = null;
	queuedMentionAccept = null;
	clearSpaceMentionHold();
	spaceMentionRemoteError = null;
	selectedSpaceMentionIndex = 0;
	selectedSpaceMentionId = null;
}

function selectSpaceMentionIndex(index: number) {
	selectedSpaceMentionIndex = index;
	selectedSpaceMentionId = mentionItems[index]?.id ?? null;
}

function selectMentionTab(tab: MentionTab) {
	mentionTab = tab;
	selectedSpaceMentionIndex = 0;
	selectedSpaceMentionId = null;
}

function refreshMentionMembers() {
	const spaceId = currentSpaceId;
	if (!spaceId) {
		mentionMembers = [];
		mentionMembersReady = true;
		return;
	}
	const cached = getCachedSpaceMembers(spaceId);
	const settle = () => {
		if (currentSpaceId === spaceId) mentionMembersReady = true;
	};
	mentionMembers = cached ?? [];
	mentionMembersReady = cached != null;
	if (!cached) window.setTimeout(settle, REMOTE_MENTION_GRACE_MS);
	void fetchSpaceMembersWithCache(spaceId)
		.then((members) => {
			if (currentSpaceId === spaceId) mentionMembers = members;
		})
		.catch(() => undefined)
		.finally(settle);
}

function refreshOfficialSpaceMention() {
	officialSpaceMention ??= peekOfficialSpaceMention();
	void loadOfficialSpaceMention().then((item) => {
		if (item) officialSpaceMention = item;
	});
}

function clearSpaceMentionHold() {
	spaceMentionHoldExpired = false;
	if (spaceMentionHoldTimer != null) {
		window.clearTimeout(spaceMentionHoldTimer);
		spaceMentionHoldTimer = null;
	}
}

function refreshSpaceMentionCorpus(retry = true) {
	loadSpaceMentionCorpus(authStore.userUuid).then(
		(corpus) => {
			if (activeSpaceMentionSearchKey != null) spaceMentionCorpus = corpus;
		},
		(error) => {
			if (error?.name !== "AbortError")
				console.warn("[space-mentions] local load failed", error);
			if (!retry) return;
			// Safari may drop IDB after backgrounding; one delayed soft retry is enough.
			window.setTimeout(() => {
				if (activeSpaceMentionSearchKey != null)
					refreshSpaceMentionCorpus(false);
			}, LOCAL_MENTION_SEARCH_RETRY_MS);
		},
	);
}

function openSpaceMentionSearch() {
	refreshOfficialSpaceMention();
	refreshMentionMembers();
	mentionConnections = account.connections.data?.connections ?? [];
	mentionMachines = account.machines.data;
	spaceMentionCorpus = peekSpaceMentionCorpus(authStore.userUuid);
	if (!spaceMentionCorpus.loaded) {
		spaceMentionHoldTimer = window.setTimeout(() => {
			spaceMentionHoldTimer = null;
			spaceMentionHoldExpired = true;
		}, LOCAL_MENTION_HOLD_MS);
	}
	refreshSpaceMentionCorpus();
}

function scheduleSpaceMentionSearch(
	trigger: {
		start: number;
		query: string;
	} | null,
) {
	if (!trigger) {
		if (activeSpaceMentionSearchKey != null) resetSpaceMentionSearch();
		return;
	}

	const q = trigger.query.trim();
	const searchKey = mentionSearchKey(trigger, currentSpaceId);
	if (searchKey === activeSpaceMentionSearchKey) return;
	const opening = activeSpaceMentionSearchKey == null;

	abortSpaceMentionSearch();
	activeSpaceMentionSearchKey = searchKey;
	if (opening) openSpaceMentionSearch();
	spaceMentionRemoteError = null;
	if (q.length < 2) return;
	const token = spaceMentionSearchToken;
	const fallBack = () => {
		if (token === spaceMentionSearchToken) spaceMentionFallbackKey = searchKey;
	};
	spaceMentionRemoteController = new AbortController();
	spaceMentionDebounceTimer = window.setTimeout(() => {
		spaceMentionGraceTimer = window.setTimeout(
			fallBack,
			REMOTE_MENTION_GRACE_MS,
		);
		void searchRemoteSpaceMentions(q, {
			signal: spaceMentionRemoteController?.signal,
			currentSpaceId,
		})
			.then(({ items, degraded }) => {
				if (token !== spaceMentionSearchToken) return;
				remoteSpaceMentionResult = { key: searchKey, items };
				spaceMentionRemoteError = null;
				if (degraded) fallBack();
			})
			.catch((error) => {
				if (token !== spaceMentionSearchToken || error?.name === "AbortError")
					return;
				spaceMentionRemoteError =
					error instanceof Error ? error.message : "server unavailable";
				fallBack();
			})
			.finally(() => {
				if (token === spaceMentionSearchToken && spaceMentionGraceTimer != null)
					window.clearTimeout(spaceMentionGraceTimer);
			});
	}, 180);
}

function applySpaceMention(item: MentionSuggestion) {
	const trigger = spaceMentionTrigger;
	if (!trigger) return;
	const snippet =
		item.type === "user"
			? buildUserMentionSnippet(item)
			: item.type === "connection"
				? buildConnectionMentionSnippet(item)
				: item.type === "machine"
					? buildMachineMentionSnippet(item)
					: `${buildSpaceMentionMarkdown({ spaceId: item.spaceId, label: item.name })} `;
	value = value.slice(0, trigger.start) + snippet + value.slice(trigger.end);
	showSpaceMentions = false;
	spaceMentionTrigger = null;
	dismissedSpaceMentionKey = null;
	selectedSpaceMentionIndex = 0;
	selectedSpaceMentionId = null;
	requestAnimationFrame(() => {
		const pos = trigger.start + snippet.length;
		textareaEl?.focus();
		setTextareaSelection(pos);
		resizeTextarea();
		refreshMentionState();
	});
}

function insertSnippet(
	snippet: string,
	options: { focus?: boolean; replacementKey?: string } = {},
) {
	const replacement = options.replacementKey
		? composerInsertRanges.get(options.replacementKey)
		: null;
	const canReplace = Boolean(
		replacement &&
			value.slice(replacement.start, replacement.end) === replacement.text,
	);
	if (!canReplace) syncCaretFromDom();
	const start = canReplace ? (replacement?.start ?? value.length) : caret.start;
	const end = canReplace ? (replacement?.end ?? start) : caret.end;

	value = value.slice(0, start) + snippet + value.slice(end);
	const range = { start, end: start + snippet.length, text: snippet };
	if (options.replacementKey) {
		if (snippet) composerInsertRanges.set(options.replacementKey, range);
		else composerInsertRanges.delete(options.replacementKey);
	}

	requestAnimationFrame(() => {
		const pos = start + snippet.length;
		setTextareaSelection(pos);
		if (options.focus !== false) textareaEl?.focus();
		resizeTextarea();
		refreshMentionState();
	});
	return range;
}

function focusComposer() {
	requestAnimationFrame(() => {
		textareaEl?.focus();
	});
}

function pasteLargeText(text: string) {
	const file = createPastedTextFile(text);
	const canAttach =
		onpickattachment &&
		attachments.length < MAX_COMPOSER_ATTACHMENTS &&
		(mode !== "generate" || file.size <= MAX_COMPOSER_TEXT_ATTACHMENT_BYTES);
	if (canAttach) onpickattachment(entriesFromFiles([file]));
	else insertSnippet(text);
}

function handlePaste(event: ClipboardEvent) {
	const clipboardText = event.clipboardData?.getData("text/plain") ?? "";
	if (clipboardText && isLargeComposerPaste(clipboardText)) {
		event.preventDefault();
		pasteLargeText(clipboardText);
		return;
	}
	if (clipboardText) {
		pastedSpaceResolveController?.abort();
		pastedSpaceResolveController = null;
		pastedAppResolveController?.abort();
		pastedAppResolveController = null;
	}

	const pastedSpaceLinks = clipboardText
		? parseCohubSpaceUrls(clipboardText, {
				sessionSpaceId: knownSessionSpaceId,
			})
		: [];
	const pastedAppLinks = clipboardText ? parseCohubAppUrls(clipboardText) : [];
	const pastedAddresses = clipboardText
		? unresolvedCohubSpaceAddresses(clipboardText)
		: [];
	const pastedSessionIds = clipboardText
		? unresolvedCohubSessionIds(clipboardText, knownSessionSpaceId)
		: [];
	if (
		pastedSpaceLinks.length > 0 ||
		pastedAppLinks.length > 0 ||
		pastedAddresses.length > 0 ||
		pastedSessionIds.length > 0
	) {
		event.preventDefault();
		const spaceLabels = new Map<string, string>();
		const appLabels = new Map<string, string>();
		const knownSpaces = new Map<string, SpaceMentionSuggestion>();
		for (const item of spaceMentionItems ?? [])
			knownSpaces.set(item.spaceId, item);
		for (const link of pastedSpaceLinks) {
			const label = link.sessionId ? null : knownSpaces.get(link.spaceId)?.name;
			if (label) spaceLabels.set(getCohubLinkMentionKey(link), label);
		}

		const renderSegment = () =>
			replaceCohubResourceUrls(clipboardText, {
				space: (link) => spaceLabels.get(getCohubLinkMentionKey(link)),
				app: (link) => appLabels.get(getCohubAppLinkKey(link)),
				sessionSpaceId: knownSessionSpaceId,
			});
		let renderedSegment = renderSegment();
		const inserted = insertSnippet(renderedSegment);
		const applyResolvedLabels = () => {
			if (value.slice(inserted.start, inserted.end) !== renderedSegment) return;
			const nextSegment = renderSegment();
			if (nextSegment === renderedSegment) return;
			value =
				value.slice(0, inserted.start) +
				nextSegment +
				value.slice(inserted.end);
			inserted.end = inserted.start + nextSegment.length;
			renderedSegment = nextSegment;
			scheduleResizeTextarea();
			scheduleCaretSyncAndRefresh();
		};

		const unresolvedSpaces = pastedSpaceLinks.filter(
			(link) => !spaceLabels.has(getCohubLinkMentionKey(link)),
		);
		if (
			unresolvedSpaces.length > 0 ||
			pastedAddresses.length > 0 ||
			pastedSessionIds.length > 0
		) {
			const controller = new AbortController();
			pastedSpaceResolveController = controller;
			void Promise.all([
				...pastedAddresses.map(confirmSpaceAddress),
				confirmCohubSessionLinks(pastedSessionIds, {
					signal: controller.signal,
				}).then((labels) => {
					for (const [key, label] of labels) spaceLabels.set(key, label);
				}),
			])
				.then(() =>
					resolveCohubLinkMentionLabels(
						parseCohubSpaceUrls(clipboardText, {
							sessionSpaceId: knownSessionSpaceId,
						}).filter((link) => !spaceLabels.has(getCohubLinkMentionKey(link))),
						{ signal: controller.signal },
					),
				)
				.then((labels) => {
					if (controller.signal.aborted) return;
					for (const [key, label] of labels) spaceLabels.set(key, label);
					applyResolvedLabels();
				})
				.catch((error) => {
					if (error?.name !== "AbortError")
						console.warn("[space-mentions] pasted link resolve failed", error);
				});
		}

		if (pastedAppLinks.length > 0) {
			const controller = new AbortController();
			pastedAppResolveController = controller;
			void resolveCohubAppLinkMentionLabels(pastedAppLinks, {
				signal: controller.signal,
			})
				.then((labels) => {
					if (controller.signal.aborted || labels.size === 0) return;
					for (const [key, label] of labels) appLabels.set(key, label);
					applyResolvedLabels();
				})
				.catch((error) => {
					if (error?.name !== "AbortError")
						console.warn("[work-mentions] pasted link resolve failed", error);
				});
		}
		return;
	}

	const files = Array.from(event.clipboardData?.items ?? [])
		.filter((item) => item.kind === "file")
		.map((item) => item.getAsFile())
		.filter((file): file is File => file instanceof File);

	if (files.length === 0) return;
	event.preventDefault();
	onpickattachment?.(entriesFromFiles(files));
}

onMount(() => {
	if (mobileAutoFocusOnMount || !isMobileComposerInput()) focusComposer();
	const handleComposerInsert = (event: Event) => {
		const custom = event as CustomEvent<{
			snippet?: string;
			focus?: boolean;
			replacementKey?: string;
		}>;
		const snippet = custom.detail?.snippet;
		if (snippet === undefined) return;
		insertSnippet(snippet, {
			focus: custom.detail.focus,
			replacementKey: custom.detail.replacementKey,
		});
	};
	const handleFocusComposer = () => focusComposer();
	const handleViewportResize = () => scheduleResizeTextarea();
	const handleComposerAttachFiles = (event: Event) => {
		const custom = event as CustomEvent<{ files?: File[] }>;
		const files = custom.detail?.files;
		if (!files || files.length === 0) return;
		onpickattachment?.(files);
		focusComposer();
	};
	if (!embedded) {
		window.addEventListener("cohub:composer-focus", handleFocusComposer);
		window.addEventListener("cohub:composer-insert", handleComposerInsert);
		window.addEventListener(
			"cohub:composer-attach-files",
			handleComposerAttachFiles,
		);
	}
	window.addEventListener("resize", handleViewportResize);
	window.visualViewport?.addEventListener("resize", handleViewportResize);
	return () => {
		window.removeEventListener("cohub:composer-focus", handleFocusComposer);
		window.removeEventListener("cohub:composer-insert", handleComposerInsert);
		window.removeEventListener(
			"cohub:composer-attach-files",
			handleComposerAttachFiles,
		);
		window.removeEventListener("resize", handleViewportResize);
		window.visualViewport?.removeEventListener("resize", handleViewportResize);
		unbindSelectionChangeListener();
		spaceMentionRemoteController?.abort();
		pastedSpaceResolveController?.abort();
		pastedAppResolveController?.abort();
		closeVoiceInput();
		cancelScheduledResize();
		cancelScheduledCaretSync();
		if (spaceMentionDebounceTimer != null)
			window.clearTimeout(spaceMentionDebounceTimer);
		if (spaceMentionHoldTimer != null)
			window.clearTimeout(spaceMentionHoldTimer);
		if (blurCloseTimer != null) window.clearTimeout(blurCloseTimer);
	};
});

$effect(() => {
	value;
	attachments.length;
	isComposerExpanded;
	scheduleResizeTextarea();
});

$effect(() => {
	if (!isComposerExpanded || !textareaEl) return;
	const targets = [
		textareaEl.closest(COMPOSER_BOUNDS_SELECTOR),
		textareaEl.closest(COMPOSER_CHROME_SELECTOR),
	].filter((target) => target !== null);
	if (targets.length === 0) return;
	const observer = new ResizeObserver(() => scheduleResizeTextarea());
	for (const target of targets) observer.observe(target);
	return () => observer.disconnect();
});

$effect(() => {
	slashCommandQuery;
	selectedPromptIndex = 0;
});

$effect(() => {
	modeSuggestions;
	selectedModeSuggestionIndex = 0;
});

$effect(() => {
	const shouldShow =
		slashCommandActive &&
		!showSpaceMentions &&
		(slashCommandResults.length > 0 || slashCommandLoading);
	showPromptSuggestions = shouldShow;
	if (!shouldShow) {
		selectedPromptIndex = 0;
		return;
	}
	selectedPromptIndex = Math.min(
		selectedPromptIndex,
		Math.max(slashCommandResults.length - 1, 0),
	);
});

// Fallback for external value changes (draft restore, parent bind, etc.).
// Input/caret paths also refresh; rAF coalescing keeps this cheap.
$effect(() => {
	value;
	slashCommandActive;
	scheduleCaretSyncAndRefresh();
});

$effect(() => {
	const index = selectedSpaceMentionId
		? mentionItems.findIndex((item) => item.id === selectedSpaceMentionId)
		: -1;
	if (index === -1) selectedSpaceMentionId = null;
	selectedSpaceMentionIndex = Math.max(index, 0);
});
const shortViewport = $derived(useShortViewport());
const hideQuickActionsForShortViewport = $derived(
	shortViewport && isTextareaFocused,
);
</script>

<div bind:this={rootEl} class={embedded ? "session-composer-root" : "session-composer-root chat-gutter-x pb-[calc(0.75rem+var(--safe-area-bottom))] pt-2 sm:pb-4"}>
	<div class={embedded ? "relative" : "relative mx-auto max-w-[var(--chat-content-max-width)]"}>
		{#if quickActions.length > 0 && !hideQuickActionsForShortViewport}
			<div class="session-composer-quick-actions mb-2">
				<SessionChatQuickActions
					actions={quickActions}
					disabled={disabled || sending}
					onsend={(action) => {
						onquickaction?.(action);
					}}
				/>
			</div>
		{/if}
		{#if streamError}
			{#if showBillingAction}
				<button type="button" class="mb-3 flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-error-soft/25 bg-error-bg px-3 py-2 text-left text-[11px] text-error-soft transition-colors hover:border-error-soft/40 hover:bg-error-bg/80 focus:outline-none focus:ring-1 focus:ring-error-soft/40" onclick={() => (billingIntent ? billingConversion.openFromIntent(billingIntent) : billingConversion.openFallbackHard())}>
					<span class="min-w-0 break-words">{streamError}</span>
				</button>
			{:else}
				<div class="mb-3 flex items-baseline justify-between gap-3 rounded-2xl border border-error-soft/25 bg-error-bg px-3 py-2 text-[11px] text-error-soft">
					<span class="min-w-0 break-words">{streamError}</span>
					{#if streamErrorHref}
						<a href={streamErrorHref} class="shrink-0 text-error-soft/75 underline-offset-2 transition-colors hover:text-error-soft hover:underline">{m.stats_hook_logs({}, { locale })} ↗</a>
					{/if}
				</div>
			{/if}
		{/if}

		{#if voiceCall}
			<VoiceCallBar call={voiceCall} bind:orb={voiceCallOrb} />
		{:else}
		<ComposerSurface bind:element={surfaceEl} running={isRunning} onsubmit={submitDraft}>
			{#if viewportContexts.length > 0}
				<div class="mb-1.5 px-3 pt-1" data-drawer-swipe-ignore>
					<ViewportContextBlocks
						contexts={viewportContexts}
						removable
						onRemove={onremoveviewport}
					/>
				</div>
			{/if}

			{#if header}{@render header()}{/if}

			{#if attachments.length > 0}
				<div
					class={`mb-2 flex flex-wrap gap-2 overflow-y-auto px-3 pb-1 ${isComposerExpanded ? 'max-h-36' : 'max-h-24'}`}
					data-drawer-swipe-ignore
				>
					{#each attachments as attachment (attachment.id)}
						<div class={`group relative shrink-0 overflow-hidden rounded-2xl border border-border-subtle bg-bg-content transition-colors hover:border-border-strong ${attachment.kind === 'image' ? 'h-20 w-20 bg-bg-hover/45' : 'flex h-20 w-40 items-center px-3 py-2'}`}>
							{#if attachment.kind === 'image'}
								<button
									type="button"
									class="h-full w-full cursor-zoom-in p-0"
									onclick={() => openComposerImagePreview(attachment)}
									title={m.composer_preview_image({}, { locale })}
									aria-label={m.composer_preview_named_image({ name: attachment.name }, { locale })}
								>
									<img src={attachment.previewUrl} alt={attachment.name} class="h-full w-full object-contain" />
								</button>
							{:else}
								<div class="min-w-0 flex-1 pr-4">
									<div class="truncate text-[12px] font-medium leading-4 text-text-primary" title={attachment.kind === 'file' ? attachment.relativePath : attachment.name}>{attachment.kind === 'file' ? attachment.relativePath : attachment.name}</div>
									<div class="mt-0.5 flex items-center gap-1.5 text-[10px] leading-3 text-text-tertiary">
										<span>{attachment.kind === 'file' ? m.attach_file({}, { locale }) : m.attach_text({}, { locale })}</span>
										<span aria-hidden="true">·</span>
										<span>{Math.ceil(attachment.size / 1024)} KB</span>
										{#if attachment.kind === 'file'}
											<span aria-hidden="true">·</span>
											<span class="min-w-0 truncate">{attachment.status === 'uploading' ? m.attach_status_uploading({ percent: Math.round(attachment.progress ?? 0) }, { locale }) : attachment.status === 'finalizing' ? m.attach_status_finalizing({}, { locale }) : attachment.status === 'failed' ? m.attach_status_failed({}, { locale }) : m.attach_status_ready({}, { locale })}</span>
										{/if}
									</div>
								</div>
							{/if}
							{#if (attachment.kind === 'file' || attachment.kind === 'image') && (attachment.status === 'uploading' || attachment.status === 'finalizing')}
								<UploadProgress class="absolute inset-x-0 bottom-0 z-10" value={attachment.status === 'uploading' ? attachment.progress ?? 0 : null} label={m.attach_upload_named({ name: attachment.name }, { locale })} />
							{/if}
							{#if mode === "chat" && onuseassystemprompt && (attachment.kind === 'text' || (attachment.kind === 'file' && isSystemPromptFileName(attachment.name)))}
								<button
									type="button"
									class="absolute right-8.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-bg-elevated/90 text-text-tertiary opacity-0 shadow-sm ring-1 ring-border-subtle transition-[color,opacity] hover:text-text-primary group-hover:opacity-100 touch:opacity-100"
									onclick={() => onuseassystemprompt?.(attachment.id)}
									title={m.system_prompt_use({}, { locale })}
									aria-label={m.system_prompt_use({}, { locale })}
								>
									<ScrollText class="h-3.5 w-3.5" />
								</button>
							{/if}
							<button
								type="button"
								class="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-bg-elevated/90 text-text-tertiary opacity-0 shadow-sm ring-1 ring-border-subtle transition-[color,opacity] hover:text-text-primary group-hover:opacity-100 touch:opacity-100"
								onclick={() => onremoveattachment?.(attachment.id)}
								title={m.composer_remove_attachment({}, { locale })}
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
					{/each}
				</div>
			{/if}

			<div class="flex items-end gap-2">
				<div class="session-composer-input-wrap relative min-w-0 flex-1 rounded-[22px] bg-transparent px-3 py-1.5 ring-1 ring-transparent transition-colors focus-within:bg-transparent focus-within:ring-transparent">
					<input
						bind:this={fileInputEl}
						type="file"
						accept={COMPOSER_ATTACHMENT_ACCEPT}
						multiple
						class="hidden"
						onchange={(event) => {
							const files = Array.from((event.currentTarget as HTMLInputElement).files ?? []);
							onpickattachment?.(entriesFromFiles(files));
							(event.currentTarget as HTMLInputElement).value = "";
						}}
					/>

					<div class="composer-input-shell relative min-h-[44px]">
						{#if shouldRenderComposerMentionMirror}
							<div
								bind:this={mentionMirrorEl}
								class="composer-mention-mirror pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words text-[14px] leading-6 text-text-primary"
								aria-hidden="true"
							>
								{#each composerMentionTokens as token}
									{#if token.type !== 'text'}<span
										class="composer-space-mention"
										data-space-id={token.type === 'spaceMention' ? token.spaceId : undefined}
										data-work-ref={token.type === 'appMention' ? `${token.username}/${token.spaceSlug}/${token.appSlug}` : undefined}
									>@{token.label}</span>{:else}{token.text}{/if}
								{/each}
							</div>
						{/if}

						<textarea
							bind:this={textareaEl}
							bind:value
							rows="1"
							placeholder={composerPlaceholder}
							class={`relative z-[1] block min-h-[44px] w-full resize-none overflow-y-auto overscroll-contain bg-transparent px-0 py-0 text-[14px] leading-6 outline-none placeholder:text-text-placeholder ${shouldRenderComposerMentionMirror ? 'text-transparent caret-text-primary selection:bg-brand/22' : 'text-text-primary'}`}
							onpointerdown={() => {
								isTextareaFocused = true;
							}}
							oninput={handleComposerInput}
							onscroll={syncMentionMirrorScroll}
							onselect={handleComposerSelect}
							onclick={handleComposerClick}
							onkeyup={handleComposerKeyup}
							oncompositionend={handleComposerCompositionEnd}
							onpaste={handlePaste}
							onblur={handleComposerBlur}
							onfocus={handleComposerFocus}
						onkeydown={(event) => {
							if (isComposingKeyboardEvent(event)) return;

							if (event.key === 'Escape' && showSpaceMentions) {
								event.preventDefault();
								dismissSpaceMentions();
								return;
							}

							if (showSpaceMentions) {
								if (event.key === 'Tab' && event.shiftKey) {
									event.preventDefault();
									selectMentionTab(nextMentionTab(mentionTab, mentionView.filled, mentionKindOrder));
									return;
								}
								const action = getMenuNavAction(event);
								if (action === 'accept' && spaceMentionHolding && (localSpaceMentionItems.length > 0 || connectionMentionItems.length > 0 || machineMentionItems.length > 0 || peopleMentionItems.length > 0)) {
									event.preventDefault();
									queuedMentionAccept = spaceMentionKey;
									return;
								}
								if (action === 'accept' && !spaceMentionHolding && mentionItems.length > 0) {
									event.preventDefault();
									const selected = mentionItems[selectedSpaceMentionIndex];
									if (selected) applySpaceMention(selected);
									return;
								}
								if (action && action !== 'accept' && mentionItems.length > 0) {
									event.preventDefault();
									selectSpaceMentionIndex(moveMenuIndex(action, selectedSpaceMentionIndex, mentionItems.length));
									return;
								}
							}

							if (showModeSuggestions) {
								if (event.key === 'Escape') {
									event.preventDefault();
									dismissedModeSuggestionDraft = value;
									return;
								}
								const action = getMenuNavAction(event);
								if (action === 'accept') {
									event.preventDefault();
									const selected = modeSuggestions[selectedModeSuggestionIndex];
									if (selected) applyComposerModeCommand(selected);
									return;
								}
								if (action) {
									event.preventDefault();
									selectedModeSuggestionIndex = moveMenuIndex(action, selectedModeSuggestionIndex, modeSuggestions.length);
									return;
								}
							}

							if (event.key === 'Escape' && showPromptSuggestions) {
								event.preventDefault();
								showPromptSuggestions = false;
								return;
							}

							if (showPromptSuggestions && slashCommandResults.length > 0) {
								const action = getMenuNavAction(event);
								if (action === 'accept') {
									event.preventDefault();
									const selected = slashCommandResults[selectedPromptIndex];
									if (selected) applyPromptTemplate(selected);
									return;
								}
								if (action) {
									event.preventDefault();
									selectedPromptIndex = moveMenuIndex(action, selectedPromptIndex, slashCommandResults.length);
									return;
								}
							}

							if (event.key === 'Escape') {
								event.preventDefault();
								if (isComposerExpanded) {
									setComposerExpanded(false);
									return;
								}
								textareaEl?.blur();
								return;
							}

							if (
								getComposerKeyAction(event, {
									mobile: isMobileComposerInput(),
								}) === 'submit'
							) {
								event.preventDefault();
								submitDraft();
							}
						}}
						></textarea>
					</div>

					<SlashCommandMenu
						open={showPromptSuggestions}
						placement={slashMenuPlacement}
						items={slashCommandResults}
						query={slashCommandQuery}
						selectedIndex={selectedPromptIndex}
						loading={slashCommandLoading}
						onhighlight={(index) => {
							selectedPromptIndex = index;
						}}
						onselect={applyPromptTemplate}
					/>

					{#if showModeSuggestions}
						<ComposerModeMenu
							class={`absolute left-2 ${isComposerExpanded ? 'top-9' : 'bottom-[calc(100%+0.5rem)]'}`}
							items={modeSuggestions}
							current={mode}
							label={modeLabel}
							ariaLabel={m.composer_mode({}, { locale })}
							selectedIndex={selectedModeSuggestionIndex}
							onhighlight={(index) => {
								selectedModeSuggestionIndex = index;
							}}
							onselect={applyComposerModeCommand}
						/>
					{/if}

					<MentionMenu
						open={showSpaceMentions}
						placement={mentionMenuPlacement}
						frame={mentionResults.items}
						order={mentionKindOrder}
						tab={mentionTab}
						query={spaceMentionTrigger?.query ?? ""}
						selectedIndex={selectedSpaceMentionIndex}
						loading={spaceMentionLoading}
						failed={spaceMentionRemoteError !== null}
						ontab={selectMentionTab}
						onhighlight={(index) => {
							selectSpaceMentionIndex(index);
						}}
						onselect={applySpaceMention}
					/>

					<div class="session-composer-toolbar mt-1.5 flex items-center justify-between gap-2">
						<div class="flex min-w-0 items-center gap-1">
							{#if onpickattachment}
								<button
									type="button"
									class="composer-attach icon-key -ml-2 flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
									onclick={() => fileInputEl?.click()}
									disabled={disabled || sending}
									title={m.composer_add_attachment({}, { locale })}
									aria-label={m.composer_add_attachment({}, { locale })}
								>
									<Plus class="h-[17px] w-[17px]" />
								</button>
							{/if}

							<ComposerPicker
								bind:open={modelOpen}
								{mode}
								{modeLabel}
								{onmodechange}
								{runtime}
								cloud={cloud && {
									...cloud,
									label: modelControlLabel,
									ariaLabel: modelControlAriaLabel,
									meta: [
										...pricingMeta,
										...[thinkingLevelLabel, generationPolicyLabel].filter(
											(value): value is string => Boolean(value),
										),
									],
								}}
								{generation}
								estimate={generationEstimate}
								disabled={disabled || sending}
							/>
							{#if mode === "chat" && onpicksystemprompt}
								<input
									bind:this={systemPromptInputEl}
									type="file"
									accept={SYSTEM_PROMPT_ACCEPT}
									class="hidden"
									onchange={(event) => {
										const input = event.currentTarget as HTMLInputElement;
										const file = input.files?.[0];
										if (file) onpicksystemprompt?.(file);
										input.value = "";
									}}
								/>
								{#if systemPrompt}
									<div class={`flex h-7 min-w-0 shrink items-center rounded-full border pr-0.5 text-[11px] leading-none text-text-tertiary ${systemPrompt.draft ? 'border-brand/35' : 'border-border-subtle'}`}>
										<button
											type="button"
											class="flex h-full min-w-0 items-center gap-1.5 rounded-full pl-2.5 pr-1 transition-colors hover:text-text-secondary"
											disabled={disabled || sending}
											title={systemPrompt.name ?? m.system_prompt({}, { locale })}
											onclick={() => systemPromptInputEl?.click()}
										>
											<ScrollText class="h-3.5 w-3.5 shrink-0" />
											<span class="min-w-0 truncate">{systemPrompt.name ?? m.system_prompt({}, { locale })}</span>
										</button>
										{#if systemPrompt.draft}
											<button
												type="button"
												class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-bg-hover hover:text-text-primary"
												disabled={disabled || sending}
												title={m.system_prompt_discard({}, { locale })}
												aria-label={m.system_prompt_discard({}, { locale })}
												onclick={() => ondiscardsystemprompt?.()}
											>
												<X class="h-3 w-3" />
											</button>
										{/if}
									</div>
								{:else}
									<button
										type="button"
										class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
										disabled={disabled || sending}
										title={m.system_prompt_add({}, { locale })}
										aria-label={m.system_prompt_add({}, { locale })}
										onclick={() => systemPromptInputEl?.click()}
									>
										<ScrollText class="h-3.5 w-3.5" />
									</button>
								{/if}
							{/if}
						</div>

						<div class="flex items-center gap-2">
							{#if voiceState === "starting" || voiceState === "listening" || voiceError}
								{#if voiceDenied && canOpenHostPermissionSettings("microphone")}<button type="button" class="shrink-0 text-[11px] leading-none text-brand hover:underline" onclick={() => void openHostPermissionSettings("microphone")}>{m.permission_open_settings({}, { locale })}</button>{/if}
								<span class={`max-w-[160px] truncate text-[11px] leading-none ${voiceError ? 'text-error-soft' : 'text-text-placeholder'}`}>
									{voiceError ?? (voiceState === "starting" ? m.composer_voice_starting({}, { locale }) : m.composer_voice_listening({}, { locale }))}
								</span>
							{/if}
							{#if hasTextareaOverflow || isComposerExpanded}
								<button
									type="button"
									class="icon-key flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand/40"
									title={isComposerExpanded ? m.composer_collapse({}, { locale }) : m.composer_expand({}, { locale })}
									aria-label={isComposerExpanded ? m.composer_collapse({}, { locale }) : m.composer_expand({}, { locale })}
									aria-expanded={isComposerExpanded}
									onpointerdown={(event) => event.preventDefault()}
									onclick={toggleComposerExpansion}
								>
									{#if isComposerExpanded}
										<Minimize2 class="h-4 w-4" />
									{:else}
										<Maximize2 class="h-4 w-4" />
									{/if}
								</button>
							{/if}
							<button
								type="button"
								bind:this={voiceButtonEl}
								data-voice={voiceCallArmed ? undefined : voiceState}
								class={`voice-record-button relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border disabled:cursor-not-allowed disabled:opacity-50 ${voiceState === 'listening' || voiceCallArmed ? 'voice-record-button-live border-brand/45 bg-brand text-brand-contrast-fg' : voiceState === 'idle' ? 'border-transparent text-text-tertiary hover:bg-bg-hover hover:text-text-primary' : 'border-border-subtle bg-bg-hover-strong text-text-secondary'}`}
								disabled={voiceState === "idle" && (disabled || sending)}
								title={voiceState === "idle" ? m.composer_start_voice({}, { locale }) : m.composer_stop_voice({}, { locale })}
								aria-label={voiceState === "idle" ? m.composer_start_voice({}, { locale }) : m.composer_stop_voice({}, { locale })}
								aria-pressed={voiceState !== "idle"}
								oncontextmenu={(event) => event.preventDefault()}
								onpointerenter={prewarmVoiceInput}
								onpointerdown={armVoiceCall}
								onpointerup={releaseVoiceCallHold}
								onpointerleave={cancelVoiceCallHold}
								onpointercancel={cancelVoiceCallHold}
								onfocus={prewarmVoiceInput}
								onclick={handleVoiceButtonClick}
							>
								<Mic class="h-4 w-4" />
							</button>
							<ComposerSubmitButton
								label={showAbort ? m.composer_stop_generation({}, { locale }) : m.composer_send({}, { locale })}
								{submission}
								stop={showAbort}
								loading={showAbort ? aborting : sending}
								disabled={showAbort ? disabled || aborting : submitDisabled}
								onclick={showAbort ? () => onabort?.() : undefined}
							/>
						</div>
					</div>
				</div>
			</div>
		</ComposerSurface>
		{/if}
	</div>
</div>

<style>
	:global(html[data-composer-transition]) {
		view-transition-name: none;
	}

	:global(html[data-composer-transition]::view-transition) {
		pointer-events: none;
	}

	:global(::view-transition-group(session-composer)) {
		animation-duration: var(--motion-standard);
		animation-timing-function: var(--ease-out);
	}

	:global(::view-transition-image-pair(session-composer)) {
		overflow: clip;
		border-radius: var(--chat-composer-radius);
	}

	:global(::view-transition-old(session-composer)),
	:global(::view-transition-new(session-composer)) {
		inset-block: auto 0;
		animation-duration: var(--motion-touch);
	}

	.voice-record-button {
		touch-action: none;
		-webkit-user-select: none;
		user-select: none;
		-webkit-touch-callout: none;
		transition:
			color var(--motion-fast) var(--ease-out),
			background-color var(--motion-fast) var(--ease-out),
			border-color var(--motion-fast) var(--ease-out),
			box-shadow 90ms linear;
	}

	.voice-record-button-live {
		box-shadow: 0 0 0 calc(var(--voice-level, 0) * 6px)
			color-mix(in srgb, var(--brand) 24%, transparent);
	}

	@media (prefers-reduced-motion: reduce) {
		.voice-record-button-live {
			box-shadow: none;
		}
	}

	.composer-input-shell textarea,
	.composer-mention-mirror {
		font: inherit;
		font-size: 14px;
		line-height: 1.5rem;
		letter-spacing: inherit;
		tab-size: 4;
	}

	.composer-mention-mirror {
		min-height: 44px;
		overflow-wrap: anywhere;
		word-break: break-word;
	}

	:global(html[data-short-viewport]) .session-composer-root {
		padding-top: 0.25rem;
		padding-bottom: max(0.375rem, var(--safe-area-bottom));
	}

	:global(html[data-short-viewport]) .session-composer-quick-actions {
		margin-bottom: 0.25rem;
	}

	:global(html[data-short-viewport]) .session-composer-input-wrap {
		padding-top: 0.125rem;
		padding-bottom: 0.125rem;
	}

	:global(html[data-short-viewport]) .composer-input-shell,
	:global(html[data-short-viewport]) .composer-input-shell textarea,
	:global(html[data-short-viewport]) .composer-mention-mirror {
		min-height: 28px;
	}

	:global(html[data-short-viewport]) .session-composer-toolbar {
		margin-top: 0.125rem;
	}

	:global(html[data-ultra-short-viewport]) .session-composer-root {
		padding-top: 0.125rem;
		padding-bottom: max(0.25rem, var(--safe-area-bottom));
	}

	.composer-space-mention {
		display: inline;
		box-decoration-break: clone;
		-webkit-box-decoration-break: clone;
		border: 1px solid color-mix(in srgb, var(--brand) 24%, transparent);
		border-radius: 999px;
		background:
			linear-gradient(
				180deg,
				color-mix(in srgb, var(--brand) 13%, transparent),
				color-mix(in srgb, var(--brand) 8%, transparent)
			),
			var(--bg-content);
		color: var(--brand);
		font-weight: 520;
		padding: 0.03rem 0.42rem 0.08rem;
		text-shadow: 0 0 0 color-mix(in srgb, var(--brand) 44%, transparent);
		white-space: pre-wrap;
	}

	:global([data-theme="light"]) .composer-space-mention {
		background:
			linear-gradient(
				180deg,
				color-mix(in srgb, var(--brand) 10%, white),
				color-mix(in srgb, var(--brand) 5%, white)
			),
			var(--bg-content);
	}
</style>
