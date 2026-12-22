<script lang="ts">
import { type HarnessKind, harnessLabel } from "@cohub/protocol/runtime";
import type { ApprovalDecision, Ask, SessionApproval } from "@neta-art/cohub";
import {
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	FileDiff,
	Loader2,
	MessageCircleQuestion,
	TerminalSquare,
} from "lucide-svelte";
import { untrack } from "svelte";
import { askTitle, localizedAsk } from "#lib/ask-answers.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { onAskAnnounced } from "#lib/stores/session-asks.ts";
import AskCard from "./AskCard.svelte";
import { keepAskDrafts } from "./ask-drafts.svelte.ts";
import { subscribeSpaceChannel } from "./space-channel.ts";

const {
	spaceId,
	sessionId,
	withApprovals,
	asksKey,
	harnessOf,
}: {
	spaceId: string;
	sessionId: string;
	withApprovals: boolean;
	asksKey: string | null | undefined;
	harnessOf: (turnId: string) => HarnessKind;
} = $props();
const locale = $derived(getLocale());

type Item =
	| {
			kind: "approval";
			id: string;
			expiresAt: string;
			approval: SessionApproval;
	  }
	| { kind: "ask"; id: string; expiresAt: string | null; ask: Ask };

let approvals = $state<SessionApproval[]>([]);
let canDecide = $state(false);
let asks = $state<Ask[]>([]);
let currentId = $state<string | null>(null);
let collapsed = $state(false);
let deciding = $state<string | null>(null);
let error = $state("");

let reload: (() => void) | null = null;
let seenAsksKey: string | null | undefined;

const items = $derived<Item[]>([
	...approvals.map((approval) => ({
		kind: "approval" as const,
		id: approval.id,
		expiresAt: approval.expiresAt,
		approval,
	})),
	...asks.map((ask) => ({
		kind: "ask" as const,
		id: ask.id,
		expiresAt: ask.expiresAt,
		ask: localizedAsk(ask, locale),
	})),
]);
const index = $derived(
	Math.max(
		0,
		items.findIndex((item) => item.id === currentId),
	),
);
const current = $derived(items[index]);

const decisionLabel = (decision: ApprovalDecision) =>
	({
		accept: m.runtime_approval_accept,
		accept_for_session: m.runtime_approval_accept_for_session,
		decline: m.runtime_approval_decline,
	})[decision]({}, { locale });

const title = (item: Item) =>
	item.kind === "ask"
		? askTitle(item.ask, m.ask_title_default({}, { locale }))
		: (item.approval.kind === "command"
				? m.runtime_approval_request_command
				: m.runtime_approval_request_file_change)(
				{ harness: harnessLabel(harnessOf(item.approval.turnId)) },
				{ locale },
			);

const byRequested = (a: Ask, b: Ask) =>
	Date.parse(a.requestedAt) - Date.parse(b.requestedAt);
const addAsk = (ask: Ask) => {
	if (ask.status !== "pending" || asks.some((item) => item.id === ask.id))
		return;
	asks = [...asks, ask].sort(byRequested);
};

$effect(() => {
	const target = { spaceId, sessionId, withApprovals };
	const session = sdk.space(target.spaceId).session(target.sessionId);
	let latest = 0;
	const load = (withAsks: boolean) => {
		const request = ++latest;
		void Promise.all([
			target.withApprovals
				? sdk.space(target.spaceId).getSessionApprovals(target.sessionId)
				: null,
			withAsks ? session.asks() : [],
		])
			.then(([approvalList, askList]) => {
				if (request !== latest) return;
				approvals = approvalList?.approvals ?? [];
				canDecide = approvalList?.canDecide ?? false;
				asks = askList.sort(byRequested);
				if (withAsks)
					keepAskDrafts(
						target.sessionId,
						asks.map((ask) => ask.id),
					);
			})
			.catch(() => {});
	};
	approvals = [];
	asks = [];
	currentId = null;
	collapsed = false;
	error = "";
	seenAsksKey = untrack(() => asksKey);
	load(seenAsksKey !== null);
	reload = () => load(true);
	const unsubscribe = subscribeSpaceChannel(target.spaceId, (event) => {
		if (
			event.type === "session.updated" &&
			event.sessionId === target.sessionId &&
			(event.payload as { changed?: string[] }).changed?.includes(
				"awaitingInput",
			)
		)
			load(true);
	});
	const unannounce = onAskAnnounced((ask) => {
		if (ask.sessionId !== target.sessionId) return;
		addAsk(ask);
		currentId = ask.id;
		collapsed = false;
	});
	const timer = setInterval(() => {
		const now = Date.now();
		const open = (item: { expiresAt: string | null }) =>
			item.expiresAt === null || Date.parse(item.expiresAt) > now;
		if (!approvals.every(open)) approvals = approvals.filter(open);
		const live = (ask: Ask) => ask.status !== "pending" || open(ask);
		if (!asks.every(live)) asks = asks.filter(live);
	}, 30_000);
	return () => {
		latest += 1;
		reload = null;
		unsubscribe();
		unannounce();
		clearInterval(timer);
	};
});

$effect(() => {
	const key = asksKey;
	untrack(() => {
		if (key === seenAsksKey) return;
		seenAsksKey = key;
		if (key !== null) reload?.();
	});
});

const drop = (id: string) => {
	approvals = approvals.filter((item) => item.id !== id);
	asks = asks.filter((item) => item.id !== id);
};

async function decide(approval: SessionApproval, decision: ApprovalDecision) {
	if (deciding) return;
	deciding = approval.id;
	error = "";
	try {
		await sdk.space(spaceId).decideApproval(sessionId, approval.id, decision);
		drop(approval.id);
	} catch (cause) {
		error = cause instanceof Error ? cause.message : String(cause);
	} finally {
		deciding = null;
	}
}

const step = (delta: number) => {
	currentId = items[(index + delta + items.length) % items.length]?.id ?? null;
};
</script>

{#if current}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div class="chat-gutter-x">
	<div class="mx-auto max-w-[var(--chat-content-max-width)] px-5">
	<div
		class="relative -mb-2 rounded-t-[20px] border border-b-0 border-[color:var(--chat-composer-border)] bg-[var(--chat-composer-bg)] px-3.5 pb-4 pt-2 text-sm backdrop-blur-md"
		role="group"
		aria-label={title(current)}
		onkeydown={(event) => {
			if (event.key === "Escape" && !collapsed) {
				event.stopPropagation();
				collapsed = true;
			}
		}}
	>
		<div class="flex flex-col gap-2">
			<div class="flex min-w-0 items-start gap-2 text-text-primary">
				<span class="flex h-7 shrink-0 items-center text-text-tertiary">
					{#if current.kind === "ask"}<MessageCircleQuestion class="h-4 w-4" />{:else if current.approval.kind === "command"}<TerminalSquare class="h-4 w-4" />{:else}<FileDiff class="h-4 w-4" />{/if}
				</span>
				<span class="max-h-[20dvh] min-w-0 flex-1 overflow-y-auto break-words py-1 font-medium leading-5">{title(current)}</span>
				<span class="flex shrink-0 items-center gap-2">
				{#if items.length > 1}
					<button type="button" class="icon-key size-7" aria-label={m.ask_previous({}, { locale })} onclick={() => step(-1)}><ChevronLeft class="h-4 w-4" /></button>
					<span class="text-[12px] tabular-nums text-text-tertiary">{index + 1}/{items.length}</span>
					<button type="button" class="icon-key size-7" aria-label={m.ask_next({}, { locale })} onclick={() => step(1)}><ChevronRight class="h-4 w-4" /></button>
				{/if}
				<button
					type="button"
					class="icon-key size-7"
					aria-expanded={!collapsed}
					aria-label={collapsed ? m.chat_expand_message({}, { locale }) : m.common_collapse({}, { locale })}
					onclick={() => (collapsed = !collapsed)}
				><ChevronDown class="h-4 w-4 {collapsed ? 'rotate-180' : ''}" /></button>
				</span>
			</div>
			{#if !collapsed}
			<div class="-mx-1 flex max-h-[min(50dvh,28rem)] flex-col gap-2 overflow-y-auto px-1 pb-0.5">
				{#if current.kind === "ask"}
					{@const askId = current.id}
					{#key askId}
						<AskCard ask={current.ask} onsettled={() => drop(askId)} />
					{/key}
				{:else}
					{@const approval = current.approval}
					{#if approval.command}
						<pre class="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-bg-hover px-2.5 py-1.5 font-mono text-[12px] text-text-secondary">{approval.command}</pre>
					{/if}
					{#if approval.paths?.length}
						<ul class="max-h-24 overflow-auto font-mono text-[12px] text-text-secondary">
							{#each approval.paths as path}<li class="truncate">{path}</li>{/each}
						</ul>
					{/if}
					{#if approval.reason || approval.cwd}
						<p class="break-words text-[12px] text-text-tertiary">{[approval.reason, approval.cwd].filter(Boolean).join(" · ")}</p>
					{/if}
					{#if canDecide && approval.remembers && approval.decisions.includes("accept_for_session")}
						{@const remembers = approval.remembers}
						<p class="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 break-all text-[12px] text-text-tertiary">
							<span class="break-normal">{m.runtime_approval_remembers({}, { locale })}</span>
							{#each [...(remembers.rules ?? []), ...(remembers.directories ?? [])] as item}<code class="rounded bg-bg-hover px-1 font-mono text-text-secondary">{item}</code>{/each}
							{#if remembers.edits}<span class="break-normal">{m.runtime_approval_remembers_edits({}, { locale })}</span>{/if}
						</p>
					{/if}
					{#if canDecide}
						<div class="flex flex-wrap items-center gap-2">
							{#each approval.decisions as decision}
								<button type="button" class={`${decision === "accept" ? "primary-key" : decision === "decline" ? "danger-key" : "secondary-key"} min-h-9 gap-1.5 px-3`} disabled={deciding !== null} onclick={() => void decide(approval, decision)}>
									{#if deciding === approval.id && decision === "accept"}<Loader2 class="h-3.5 w-3.5 animate-spin" />{/if}
									{decisionLabel(decision)}
								</button>
							{/each}
						</div>
					{:else}
						<p class="text-[12px] text-text-tertiary" role="status">{m.runtime_approval_waiting({}, { locale })}</p>
					{/if}
					{#if error}<p role="alert" class="break-words text-[12px] text-error-soft">{error}</p>{/if}
				{/if}
			</div>
			{/if}
		</div>
	</div>
	</div>
	</div>
{/if}
