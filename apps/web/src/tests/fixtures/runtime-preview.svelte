<script lang="ts">
// Local-only browser fixture. Mounted temporarily by scripts/preview-runtime-ui.mjs.
import "../../app.css";
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import {
	APPROVAL_MODES,
	type ApprovalMode,
	type Ask,
	type HarnessKind,
	type RuntimeStatus,
} from "@neta-art/cohub";
import AskAnswerRecord from "#lib/components/AskAnswerRecord.svelte";
import type { ComposerGeneration } from "#lib/components/composer/composer-generation.ts";
import type {
	CloudModels,
	ComposerRuntime,
} from "#lib/components/composer/runtime-picker.ts";
import SessionComposer from "#lib/components/SessionComposer.svelte";
import type { ComposerMode } from "#lib/composer-mode.ts";
import SessionAwaiting from "#lib/features/session-chat/SessionAwaiting.svelte";
import SpaceWorkspaceHeader, {
	type SpaceWorkspaceHeaderContext,
} from "#lib/features/space/modules/SpaceWorkspaceHeader.svelte";
import { refreshRuntimeStatus } from "#lib/features/space/runtime-status.svelte.ts";
import { setLocalePreference } from "#lib/i18n/locale.svelte.ts";
import {
	type LocalModelSelection,
	resolveLocalModel,
} from "#lib/model-catalog.ts";
import { sdk } from "#lib/sdk.ts";

const spaceId = "11111111-1111-4111-8111-111111111111";
const models = [
	{
		harness: "pi" as const,
		provider: "anthropic",
		id: "claude-opus-4-6",
		name: "Claude Opus 4.6",
		isDefault: true,
		defaultThinkingLevel: "medium" as const,
		reasoning: true,
		thinkingLevelMap: { xhigh: "high", max: "max" },
	},
	{
		harness: "pi" as const,
		provider: "openai",
		id: "gpt-5.4",
		name: "GPT-5.4",
		reasoning: true,
		thinkingLevelMap: { xhigh: "xhigh" },
	},
	{
		harness: "codex" as const,
		provider: "openai",
		id: "gpt-5.4-codex",
		name: "GPT-5.4 Codex",
		isDefault: true,
		reasoning: true,
		defaultThinkingLevel: "medium" as const,
		serviceTiers: [{ id: "priority", name: "Fast" }],
		defaultServiceTier: "priority",
		thinkingLevelMap: {
			off: "none",
			minimal: null,
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: "xhigh",
			max: null,
		},
	},
	{
		harness: "claude" as const,
		provider: "anthropic",
		id: "default",
		name: "Default",
		isDefault: true,
		reasoning: true,
		thinkingLevelMap: {
			off: null,
			minimal: null,
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: "xhigh",
			max: "max",
		},
	},
	{
		harness: "cursor" as const,
		provider: "cursor",
		id: "default",
		name: "Default",
		isDefault: true,
	},
];
type PreviewState = "ready" | "limited" | "offline" | "unknown";
let previewState = $state<PreviewState>("ready");
let input = $state("");
let harness = $state<HarnessKind>("pi");
let chosenModels = $state<Record<string, LocalModelSelection>>({});
let approvalModes = $state<Record<string, ApprovalMode>>({});
const approvalMode = $derived(
	harness === "cohub" ? null : (approvalModes[harness] ?? null),
);
// Mirrors the session host: the composer always shows a resolved model and level.
const modelFor = (next: string) =>
	resolveLocalModel(
		models.filter((item) => item.harness === next),
		chosenModels[next] ?? null,
	);
const localModel = $derived(harness === "cohub" ? null : modelFor(harness));
let status = $state<RuntimeStatus>(makeStatus());
function makeStatus(): RuntimeStatus {
	return {
		kind: "local",
		online: previewState !== "offline",
		runtimeId: "22222222-2222-4222-8222-222222222222",
		capabilities: {
			harnesses: ["pi", "codex", "claude", "workbuddy", "cursor"],
			...(previewState === "limited"
				? {}
				: {
						approvalModes: {
							codex: [...APPROVAL_MODES],
							// Leaves one mode out to preview a disabled item.
							claude: ["inherit", "full_access", "read_only"],
						},
					}),
			models,
			commands: {
				claude: {
					listed: [
						{
							name: "usage",
							insert: "/usage",
							source: "builtin",
							description:
								"Show session cost, plan usage, and what's contributing to your limits",
						},
						{
							name: "context",
							insert: "/context",
							source: "builtin",
							description: "Show current context usage",
						},
						{
							name: "review",
							insert: "/review",
							source: "custom",
							description: "Review the current branch",
							argumentHint: "[focus]",
						},
					],
					unsupported: ["clear", "compact", "model"],
				},
				codex: {
					listed: [
						{
							name: "imagegen",
							insert: "$imagegen",
							source: "skill",
							description: "Generate images with the image tool",
						},
					],
					unsupported: [],
				},
			},
		},
		limits: {
			claude: [
				{
					provider: "anthropic",
					plan: null,
					windows: [
						{
							id: "five_hour",
							minutes: 300,
							usedPercent: 34,
							resetsAt: new Date(Date.now() + 2.5 * 3_600_000).toISOString(),
						},
						{
							id: "seven_day",
							minutes: 10_080,
							usedPercent: 86,
							resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
						},
					],
				},
			],
			codex: [
				{
					provider: "openai",
					plan: "plus",
					windows: [
						{
							id: "codex:primary",
							minutes: 300,
							usedPercent: 100,
							resetsAt: new Date(Date.now() + 40 * 60_000).toISOString(),
						},
						{
							id: "codex:secondary",
							minutes: 10_080,
							usedPercent: 12,
							resetsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
						},
					],
				},
			],
		},
		workspace: {
			online: previewState === "ready",
			observedAt: new Date().toISOString(),
		},
		fileWatcher: {
			state: "running",
			backend: "fsevents",
			observedAt: new Date().toISOString(),
		},
		observedAt: new Date(
			Date.now() - (previewState === "unknown" ? 120_000 : 0),
		).toISOString(),
	};
}
const fixtureSpace = sdk.space(spaceId);
fixtureSpace.getRuntime = async () => status;
fixtureSpace.subscribe = () => () => {};
const approvalAt = Date.now();
fixtureSpace.getSessionApprovals = async () => ({
	canDecide: true,
	approvals: [
		{
			id: "33333333-3333-4333-8333-333333333333",
			turnId: "44444444-4444-4444-8444-444444444444",
			kind: "command",
			command: "/bin/bash -lc 'pnpm install && pnpm test'",
			cwd: "/Users/me/project",
			reason: "Needs network access to install packages",
			decisions: ["accept", "accept_for_session", "decline"],
			requestedAt: new Date(approvalAt).toISOString(),
			expiresAt: new Date(approvalAt + 30 * 60_000).toISOString(),
		},
	],
});
fixtureSpace.decideApproval = async () => ({ accepted: true });
const fixtureSessionId = "55555555-5555-4555-8555-555555555555";
const fixtureAsk: Ask = {
	id: "66666666-6666-4666-8666-666666666666",
	spaceId,
	sessionId: fixtureSessionId,
	turnId: "44444444-4444-4444-8444-444444444444",
	toolCallId: null,
	title: "Generate 10 videos?",
	initiator: "agent",
	trigger: null,
	held: null,
	state: "This batch uses a premium video model and costs about 2,000 credits.",
	questions: {
		go: {
			type: "choice",
			instructions: "How should I continue?",
			criteria: {
				go: "Generate all 10",
				cheaper: "Use a cheaper model",
				stop: "Stop",
			},
		},
	},
	status: "pending",
	requestedBy: "77777777-7777-4777-8777-777777777777",
	answererId: "77777777-7777-4777-8777-777777777777",
	canAnswer: true,
	requestedAt: new Date(approvalAt).toISOString(),
	expiresAt: new Date(approvalAt + 24 * 60 * 60_000).toISOString(),
	answers: null,
	answeredBy: null,
	answeredAt: null,
	cancelledBy: null,
	canRetry: false,
	continuation: { kind: "followup", status: null, turnId: null, error: null },
};
const fixtureSession = fixtureSpace.session(fixtureSessionId);
const fixtureAsks: Ask[] = [
	fixtureAsk,
	{
		...fixtureAsk,
		id: "66666666-6666-4666-8666-666666666667",
		turnId: null,
		title: "Send this message?",
		initiator: "automation",
		trigger: { event: "session.prompt.submit" },
		held: {
			kind: "prompt",
			content: [
				{
					type: "text",
					text: "Render the full trailer in 4K with the premium model.",
				},
			],
		},
		state: {
			model: "Premium video",
			estimate: "≈ 2,000 credits",
			balance: "1,200 credits",
		},
		questions: {
			send: {
				type: "noul",
				instructions: "Send it with the premium model anyway?",
			},
			quality: {
				type: "score",
				instructions: "How much quality can you trade for cost?",
				criteria: ["None", "Some", "A lot"],
			},
		},
	},
	{
		...fixtureAsk,
		id: "66666666-6666-4666-8666-666666666668",
		title: "Pick a cover",
		canAnswer: false,
	},
	{
		...fixtureAsk,
		id: "66666666-6666-4666-8666-666666666669",
		title: "Send this message?",
		status: "answered",
		canAnswer: false,
		canRetry: true,
		held: {
			kind: "prompt",
			content: [{ type: "text", text: "Render the full trailer in 4K." }],
		},
		answers: { go: { type: "choice", choice: "go" } },
		continuation: {
			kind: "resume",
			status: "failed",
			turnId: null,
			error: "The selected model is not available right now.",
		},
	},
];
fixtureSession.asks = async () => fixtureAsks;
fixtureSession.answerAsk = async (_id, answers) => ({
	...fixtureAsk,
	status: "answered",
	answers,
});
fixtureSession.cancelAsk = async () => ({ ...fixtureAsk, status: "cancelled" });
fixtureSpace.session = () => fixtureSession;
sdk.space = () => fixtureSpace;
async function choose(next: PreviewState) {
	previewState = next;
	status = makeStatus();
	await refreshRuntimeStatus(spaceId, { force: true });
}
const context: SpaceWorkspaceHeaderContext = {
	routeView: "app",
	spaceId,
	space: null,
	activeSession: undefined,
	activeSessionArchived: false,
	activeSessionRunning: false,
	sessionArchiveFailed: false,
	activeSessionLoaded: true,
	activeSessionLoading: false,
	isNewSessionRoute: false,
	wsConnectionState: "connected",
	onlineUsers: [],
	activeRouteDetailHeader: {
		view: "app",
		id: "preview",
		title:
			"Local workspace — a long project title that should never push status offscreen",
	},
	activeSessionId: "session",
	canManageSessionAccess: true,
	isActiveSessionPublic: false,
	spaceHasMinimalAccess: false,
	readerView: false,
	signedIn: true,
	workspaceDataAllowed: true,
	capabilities: { prompt: true, edit: true, label: true },
	rightSidebarAvailable: true,
	rightSidebarCollapsed: true,
	spaceIdentity: null,
};
const noop = () => {};
const cloudModels = [
	{
		provider: "anthropic",
		id: "claude-sonnet-4-5",
		model: { name: "Claude Sonnet 4.5", cost: { input: 3, output: 15 } },
	},
	{ provider: "openai", id: "gpt-5", model: { name: "GPT-5" } },
];
let showPicker = $state(false);
let cloudOnly = $state(false);
let cloudModel = $state<{ provider: string; id: string; name?: string } | null>(
	cloudModels[0],
);
const runtime: ComposerRuntime = {
	get harness() {
		return mode === "chat" ? "cohub" : harness;
	},
	get model() {
		return localModel;
	},
	get approvalMode() {
		return approvalMode;
	},
	get local() {
		return !cloudOnly;
	},
	get online() {
		return !cloudOnly && status.online;
	},
	get harnesses() {
		return cloudOnly || mode === "chat"
			? []
			: (status.capabilities?.harnesses ?? []);
	},
	get models() {
		return status.capabilities?.models ?? [];
	},
	get commands() {
		return harness === "cohub"
			? []
			: (status.capabilities?.commands?.[harness]?.listed ?? []);
	},
	limitsFor: (next) => status.limits?.[next] ?? [],
	modelFor,
	approvalFor: (next) => ({
		modes: status.capabilities?.approvalModes?.[next] ?? [],
		mode: approvalModes[next] ?? null,
	}),
	refresh: noop,
	select: (next, model) => {
		console.log("select", next, JSON.stringify(model));
		harness = next;
		if (!model) return;
		if (next === "cohub")
			cloudModel = cloudModels.find((item) => item.id === model.id) ?? null;
		else chosenModels = { ...chosenModels, [next]: model };
	},
	setApproval: (next, mode) => {
		approvalModes = { ...approvalModes, [next]: mode };
	},
};

let mode = $state<ComposerMode>("agent");
const imageContent = {
	input: [{ type: "text" }, { type: "image", max: 4 }],
	output: [{ type: "image" }],
};
const ratios = {
	type: "string",
	enum: ["1:1", "3:4", "4:3", "9:16", "16:9"],
	default: "1:1",
};
const generationModels = [
	{
		model: "seedream-4",
		title: "Seedream 4",
		category: "image",
		content: imageContent,
		parameters: {
			aspect_ratio: ratios,
			n: { type: "integer", min: 1, max: 4, default: 1 },
			resolution: { type: "string", enum: ["1K", "2K", "4K"], default: "2K" },
			seed: { type: "integer" },
		},
	},
	{
		model: "gpt-image-2",
		title: "GPT Image 2",
		category: "image",
		content: imageContent,
		parameters: { aspect_ratio: ratios },
	},
	{
		model: "veo-4",
		title: "Veo 4",
		category: "video",
		content: { input: [{ type: "text" }], output: [{ type: "video" }] },
		parameters: {
			aspect_ratio: ratios,
			duration: { type: "integer", enum: [4, 8], default: 8 },
		},
	},
] as unknown as PublicGenerationDeclaration[];
let generationModelId = $state("seedream-4");
let generationParameters = $state<Record<string, Record<string, unknown>>>({});
let generationCount = $state(1);
const generation: ComposerGeneration = {
	get model() {
		return (
			generationModels.find((item) => item.model === generationModelId) ?? null
		);
	},
	models: generationModels,
	get parameters() {
		return generationParameters[generationModelId] ?? {};
	},
	get count() {
		return generationCount;
	},
	loading: false,
	loaded: true,
	error: null,
	load: noop,
	select: (id) => {
		generationModelId = id;
	},
	setParameter: (name, value) => {
		generationParameters = {
			...generationParameters,
			[generationModelId]: {
				...generationParameters[generationModelId],
				[name]: value,
			},
		};
	},
	setCount: (count) => {
		generationCount = count;
	},
	reset: () => {
		generationParameters = { ...generationParameters, [generationModelId]: {} };
		generationCount = 1;
	},
};
let policyMode = $state<"auto" | "limited">("auto");
let policyModels = $state(new Set<string>());
const cloud = $derived<Pick<CloudModels, "list" | "onOpen">>({
	list: {
		models: cloudModels,
		currentModel: cloudModel,
		generationModels,
		generationPolicyMode: policyMode,
		selectedGenerationModels: policyModels,
		onGenerationPolicyModeChange: (next) => {
			policyMode = next;
		},
		onGenerationModelToggle: (id, selected) => {
			const next = new Set(policyModels);
			if (selected) next.add(id);
			else next.delete(id);
			policyModels = next;
		},
	},
});
</script>

<svelte:head><title>Runtime UI verification</title></svelte:head>
<div class="flex h-dvh flex-col bg-bg-primary text-text-primary">
	<SpaceWorkspaceHeader {context} sessionRename={{ renaming: false, value: "", saving: false, failed: false }} resourceActions={{ open: false, available: true }} actions={{ openShareModal: noop, startSessionRename: noop, cancelSessionRename: noop, submitSessionRename: noop, setSessionRenameValue: noop, toggleResourceActionMenu: noop, closeResourceActionMenu: noop, labelHeaderResource: noop, insertHeaderReference: noop, toggleSessionArchive: noop, toggleRightSidebar: noop, openDisplay: noop }} />
	<main class="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
		<div class="flex flex-wrap gap-2 text-sm">
			{#each ["ready", "limited", "offline", "unknown"] as value}<button class="rounded border border-border-subtle px-2 py-1" onclick={() => void choose(value as PreviewState)}>{value}</button>{/each}
			<button class="rounded border border-border-subtle px-2 py-1" onclick={() => setLocalePreference("zh-CN")}>中文</button>
			<button class="rounded border border-border-subtle px-2 py-1" onclick={() => setLocalePreference("en")}>EN</button>
			<button class="rounded border border-border-subtle px-2 py-1" onclick={() => document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"}>Theme</button>
		</div>
		<div class="flex-1 text-sm text-text-tertiary">Isolated fixtures · no account or model requests</div>
		<button class="rounded border border-border-subtle px-2 py-1" onclick={() => { showPicker = true; }}>open picker</button>
		<button class="rounded border border-border-subtle px-2 py-1" onclick={() => { cloudOnly = !cloudOnly; }}>cloud only</button>
		<output aria-label="Approval selection">{approvalMode ?? "unset"}</output>
		<output aria-label="Model selection">{JSON.stringify(localModel)}</output>
		<div class="ml-auto max-w-md rounded-2xl bg-bg-surface px-3.5 py-2.5"><AskAnswerRecord record={{ id: fixtureAsk.id, title: fixtureAsk.title, questions: fixtureAsk.questions, answers: { go: { type: "choice", choice: "cheaper", text: "draft quality is fine" } } }} /></div>
		<SessionAwaiting {spaceId} sessionId="55555555-5555-4555-8555-555555555555" withApprovals asksKey={undefined} harnessOf={() => (harness === "cohub" ? "codex" : harness)} />
		<SessionComposer bind:value={input} bind:modelOpen={showPicker} {mode} onmodechange={(next) => (mode = next)} {runtime} {cloud} {generation} currentModel={cloudModel} onsubmit={noop} onpickattachment={noop} onpicksystemprompt={noop} />
	</main>
</div>
