<script lang="ts">
import type { Ask, AskAnswer, AskQuestion } from "@neta-art/cohub";
import { HttpError, isAskStalled } from "@neta-art/cohub";
import { Loader2, Square, SquareCheck } from "lucide-svelte";
import { askAnswerLabel } from "#lib/ask-answers.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { insertComposerSnippet } from "#lib/stores/composer-insert.ts";
import {
	askDraft,
	clearAskDraft,
	type AskPick as Pick,
} from "./ask-drafts.svelte.ts";

const {
	ask,
	onsettled,
}: {
	ask: Ask;
	onsettled: () => void;
} = $props();
const locale = $derived(getLocale());

const draft = $derived(askDraft(ask));
let busy = $state<"answer" | "cancel" | "retry" | null>(null);
let error = $state("");

const view = $derived((ask.canChange && draft.update) || ask);
const entries = $derived(Object.entries(view.questions));
let changing = $state(false);
let failed = $state(false);
let revision = $state(0);
const single = $derived(entries.length === 1);
const titled = $derived(
	Boolean(ask.title) ||
		!single ||
		entries[0]?.[1].instructions !==
			Object.values(ask.questions)[0]?.instructions,
);
const context = $derived(failed ? undefined : view.state);
const stalled = $derived(isAskStalled(ask));
const heldText = $derived(
	(ask.held?.content ?? [])
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("\n\n"),
);
const complete = $derived(
	entries.every(
		([key]) => key in draft.picks || Boolean(draft.texts[key]?.trim()),
	),
);
const multiple = (question: AskQuestion) =>
	question.type === "choice" && question.multiple === true;
// One single-pick question answers on the first click; several picks need a submit.
const instant = $derived.by(() => {
	const [key, question] = entries[0] ?? [];
	return (
		!ask.canChange &&
		!ask.defaults &&
		single &&
		!!question &&
		!multiple(question) &&
		!draft.writing[key ?? ""]
	);
});
const answered = $derived(
	entries.flatMap(([key, question]) => {
		const answer = ask.answers?.[key];
		if (!answer) return [];
		const note =
			answer.type !== "text" && answer.text ? ` — ${answer.text}` : "";
		const label = `${askAnswerLabel(question, answer, locale)}${note}`;
		return [titled ? `${question.instructions} ${label}` : label];
	}),
);

const options = (
	question: AskQuestion,
): Array<{ value: Pick; label: string; detail?: string }> => {
	if (question.type === "noul")
		return [
			{ value: true as Pick, label: m.ask_yes({}, { locale }) },
			{ value: false as Pick, label: m.ask_no({}, { locale }) },
		];
	if (question.type === "choice")
		return Object.entries(question.criteria).map(([value, label]) => ({
			value,
			label,
			detail: question.details?.[value],
		}));
	return question.criteria.map((label, value) => ({
		value: value as Pick,
		label,
	}));
};

const picked = (key: string, value: Pick) => {
	const current = draft.picks[key];
	return Array.isArray(current)
		? current.includes(value as string)
		: current === value;
};

const optionClass = (key: string, question: AskQuestion, value: Pick) => {
	if (instant)
		return question.type === "noul" && value === true
			? "primary-key"
			: "secondary-key";
	return picked(key, value) ? "primary-key" : "secondary-key";
};

function answerFor(key: string, question: AskQuestion): AskAnswer | null {
	const text = draft.texts[key]?.trim() || undefined;
	const pick = draft.picks[key];
	if (pick === undefined) return text ? { type: "text", text } : null;
	const note = text ? { text } : {};
	if (Array.isArray(pick)) return { type: "choices", choices: pick, ...note };
	if (question.type === "noul")
		return { type: "noul", noul: pick as boolean, ...note };
	if (question.type === "choice")
		return { type: "choice", choice: pick as string, ...note };
	return { type: "score", score: pick as number, ...note };
}

function answers() {
	const result: Record<string, AskAnswer> = {};
	for (const [key, question] of entries) {
		const answer = answerFor(key, question);
		if (answer) result[key] = answer;
	}
	return result;
}

const draftKey = $derived(ask.canChange ? JSON.stringify(answers()) : "");
let initialDraft = true;
const seenDrafts = new Set<string>();
$effect(() => {
	if (!ask.canChange || !ask.canAnswer) return;
	const key = draftKey;
	const attempt = revision;
	if (initialDraft && key === "{}" && !attempt) return;
	initialDraft = false;
	const controller = new AbortController();
	const { signal } = controller;
	changing = true;
	failed = false;
	const timer = setTimeout(async () => {
		if (seenDrafts.has(key) || seenDrafts.size >= 10) {
			changing = false;
			failed = true;
			return;
		}
		const sent: Record<string, AskAnswer> = JSON.parse(key);
		try {
			const session = sdk.space(ask.spaceId).session(ask.sessionId);
			const result = await session.changeAsk(ask.id, sent, { signal });
			if (signal.aborted || draftKey !== key) return;
			draft.apply(result, sent);
			if (draftKey === key) seenDrafts.clear();
			else seenDrafts.add(key);
		} catch (cause) {
			if (signal.aborted) return;
			if (settledElsewhere(cause)) settle();
			else failed = true;
		} finally {
			if (!signal.aborted) changing = false;
		}
	}, 400);
	return () => {
		clearTimeout(timer);
		controller.abort();
		changing = false;
	};
});

const settledElsewhere = (cause: unknown) =>
	cause instanceof HttpError && (cause.status === 409 || cause.status === 410);

function settle() {
	clearAskDraft(ask.id);
	onsettled();
}

async function run(kind: "answer" | "cancel" | "retry") {
	if (busy || (kind === "answer" && (changing || failed))) return;
	busy = kind;
	error = "";
	const session = sdk.space(ask.spaceId).session(ask.sessionId);
	try {
		if (kind === "cancel") {
			await session.cancelAsk(ask.id);
			if (heldText) insertComposerSnippet(heldText, { focus: true });
		} else if (kind === "retry") {
			await session.answerAsk(ask.id, ask.answers ?? {});
		} else {
			const resume = draft.afterAnswer;
			const settled = await session.answerAsk(ask.id, answers());
			if (settled.status === "answered") resume?.();
		}
		settle();
	} catch (cause) {
		if (settledElsewhere(cause)) settle();
		else error = cause instanceof Error ? cause.message : String(cause);
	} finally {
		busy = null;
	}
}

function pick(key: string, question: AskQuestion, value: Pick) {
	seenDrafts.clear();
	if (multiple(question)) {
		const current = draft.picks[key];
		const choices = Array.isArray(current) ? current : [];
		const next = choices.includes(value as string)
			? choices.filter((choice) => choice !== value)
			: [...choices, value as string];
		if (next.length) draft.picks[key] = next;
		else draft.clearPick(key);
		return;
	}
	if (!instant && picked(key, value)) return draft.clearPick(key);
	draft.picks[key] = value;
	if (instant) void run("answer");
}

function onkeydown(event: KeyboardEvent) {
	if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && complete) {
		event.preventDefault();
		void run("answer");
	}
}

const imageUrl = (item: unknown) => {
	if (!item || typeof item !== "object") return null;
	const value = (item as { image_url?: unknown }).image_url;
	const url =
		typeof value === "string"
			? value
			: (value as { url?: unknown } | undefined)?.url;
	return typeof url === "string" && /^(https?:|data:image\/)/.test(url)
		? url
		: null;
};
const display = (value: unknown) =>
	typeof value === "string" ? value : JSON.stringify(value);
const dismissLabel = $derived(
	ask.held ? m.ask_dont_send({}, { locale }) : m.ask_dismiss({}, { locale }),
);
</script>

{#snippet spinner(active: boolean)}
	{#if active}<Loader2 class="h-3.5 w-3.5 animate-spin" />{/if}
{/snippet}

{#snippet held()}
	{#if heldText}
		<p class="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-md bg-bg-hover px-2.5 py-1.5 text-[13px] text-text-secondary">{heldText}</p>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex flex-col gap-2" {onkeydown}>
	{#if stalled}
		<p class="break-words text-[13px] text-warning-soft" role="status">
			{ask.continuation.status === "blocked" ? m.ask_stalled_blocked({}, { locale }) : m.ask_stalled_failed({}, { locale })}{ask.continuation.error ? ` ${ask.continuation.error}` : ""}
		</p>
		{@render held()}
		{#if answered.length}
			<p class="break-words text-[12px] text-text-tertiary">{m.ask_your_answer({ answer: answered.join(" · ") }, { locale })}</p>
		{/if}
		{#if ask.canRetry}
			<div class="flex flex-wrap items-center gap-2">
				{#if ask.continuation.status === "failed"}
					<button type="button" class="primary-key min-h-9 px-3" disabled={busy !== null} aria-busy={busy === "retry"} onclick={() => void run("retry")}>{@render spinner(busy === "retry")}{m.ask_retry({}, { locale })}</button>
				{/if}
				<button type="button" class="secondary-key min-h-9 px-3" disabled={busy !== null} aria-busy={busy === "cancel"} onclick={() => void run("cancel")}>
					{heldText ? m.ask_restore({}, { locale }) : m.ask_dismiss({}, { locale })}
				</button>
			</div>
		{/if}
	{:else}
		{@render held()}
		{#if heldText}
			<p class="text-[12px] text-text-tertiary">{m.ask_held({}, { locale })}</p>
		{/if}
		{#if ask.canChange}
			<div class="flex items-center gap-2 text-[12px] text-text-secondary" role="status">
				{#if failed}
					{m.ask_change_failed({}, { locale })}
					<button type="button" class="secondary-key min-h-8 px-2" onclick={() => { seenDrafts.clear(); revision++; }}>{m.ask_retry({}, { locale })}</button>
				{:else}
					{m.ask_change_notice({}, { locale })}{@render spinner(changing)}
				{/if}
			</div>
		{/if}
		{#if typeof context === "string"}
			<p aria-live="polite" aria-busy={changing} class:opacity-50={changing} class="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[13px] text-text-secondary">{context}</p>
		{:else if Array.isArray(context)}
			<div class:opacity-50={changing} class="flex max-h-48 flex-wrap gap-2 overflow-auto">
				{#each context as item, index (index)}
					{@const url = imageUrl(item)}
					{#if url}
						<a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" class="h-20 rounded-md object-cover" loading="lazy" /></a>
					{:else}
						<p class="w-full whitespace-pre-wrap break-words text-[13px] text-text-secondary">{display(item)}</p>
					{/if}
				{/each}
			</div>
		{:else if context}
			<dl class:opacity-50={changing} class="grid max-h-40 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 overflow-auto text-[12px]">
				{#each Object.entries(context) as [key, value] (key)}
					<dt class="text-text-tertiary">{key}</dt>
					<dd class="min-w-0 break-words text-text-secondary">{display(value)}</dd>
				{/each}
			</dl>
		{/if}

		<div class="flex flex-col gap-3">
		{#each entries as [key, question] (key)}
			<div class="flex flex-col gap-1.5" role="group" aria-label={question.instructions}>
				{#if titled}
					<p class="break-words text-[13px] text-text-primary">{question.instructions}</p>
				{/if}
				{#if ask.canAnswer}
					<div class="flex flex-wrap items-center gap-2">
						{#each options(question) as option (option.value)}
							<button
								type="button"
								class="{optionClass(key, question, option.value)} min-h-9 px-3 py-1.5 text-start"
								aria-pressed={instant ? undefined : picked(key, option.value)}
								aria-busy={instant && busy === "answer" && draft.picks[key] === option.value}
								disabled={busy !== null}
								onclick={() => pick(key, question, option.value)}
							>{@render spinner(instant && busy === "answer" && draft.picks[key] === option.value)}{#if multiple(question)}{@const Mark = picked(key, option.value) ? SquareCheck : Square}<Mark class="h-3.5 w-3.5 shrink-0 self-start mt-[3px]" aria-hidden="true" />{/if}{#if option.detail}<span class="flex flex-col gap-0.5"><span>{option.label}</span><span class="text-[12px] font-normal opacity-70">{option.detail}</span></span>{:else}{option.label}{/if}</button>
						{/each}
						{#if !draft.writing[key]}
							<button type="button" class="min-h-9 rounded-md px-2 text-[13px] text-text-secondary hover:text-text-primary disabled:opacity-50" disabled={busy !== null} onclick={() => (draft.writing[key] = true)}>{m.ask_other({}, { locale })}</button>
						{/if}
						{#if instant}
							<button type="button" class="secondary-key ms-auto min-h-9 px-3 text-text-secondary" disabled={busy !== null} aria-busy={busy === "cancel"} onclick={() => void run("cancel")}>{dismissLabel}</button>
						{/if}
					</div>
					{#if draft.writing[key]}
						<!-- svelte-ignore a11y_autofocus -->
						<textarea
							class="min-h-16 w-full resize-y rounded-md border border-border-subtle bg-bg-surface px-2.5 py-1.5 text-[13px] text-text-primary placeholder:text-text-placeholder focus:outline-2 focus:outline-brand/60"
							maxlength={4000}
							disabled={busy !== null}
							autofocus
							placeholder={key in draft.picks ? m.ask_note_placeholder({}, { locale }) : m.ask_other_placeholder({}, { locale })}
							oninput={() => seenDrafts.clear()}
							bind:value={draft.texts[key]}
						></textarea>
					{/if}
				{/if}
			</div>
		{/each}
		</div>

		{#if !ask.canAnswer}
			<p class="text-[12px] text-text-tertiary" role="status">{m.ask_waiting({}, { locale })}</p>
		{:else if !instant}
			<div class="flex flex-wrap items-center gap-2">
				<button type="button" class="primary-key min-h-9 px-3" disabled={!complete || changing || failed || busy !== null} aria-busy={busy === "answer"} onclick={() => void run("answer")}>{@render spinner(busy === "answer")}{m.ask_submit({}, { locale })}</button>
				<button type="button" class="secondary-key ms-auto min-h-9 px-3 text-text-secondary" disabled={busy !== null} aria-busy={busy === "cancel"} onclick={() => void run("cancel")}>{dismissLabel}</button>
			</div>
		{/if}
	{/if}
	{#if error}<p role="alert" class="break-words text-[12px] text-error-soft">{error}</p>{/if}
</div>
