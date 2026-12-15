<script lang="ts">
import type { Ask, AskAnswer, DecisionQuestion } from "@neta-art/cohub";
import { HttpError, isAskStalled } from "@neta-art/cohub";
import AskAnswerRecord from "#lib/components/AskAnswerRecord.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { insertComposerSnippet } from "#lib/stores/composer-insert.ts";

const {
	ask,
	onsettled,
}: {
	ask: Ask;
	onsettled: () => void;
} = $props();
const locale = $derived(getLocale());

type Pick = string | number | boolean;
let picks = $state<Record<string, Pick>>({});
let texts = $state<Record<string, string>>({});
let writing = $state<Record<string, boolean>>({});
let busy = $state<"answer" | "cancel" | "retry" | null>(null);
let error = $state("");

const entries = $derived(Object.entries(ask.questions));
const stalled = $derived(isAskStalled(ask));
const heldText = $derived(
	(ask.held?.content ?? [])
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("\n\n"),
);
const complete = $derived(
	entries.every(([key]) => key in picks || Boolean(texts[key]?.trim())),
);
const instant = $derived(
	entries.length === 1 && !writing[entries[0]?.[0] ?? ""],
);

const options = (question: DecisionQuestion) => {
	if (question.type === "noul")
		return [
			{ value: true as Pick, label: m.ask_yes({}, { locale }) },
			{ value: false as Pick, label: m.ask_no({}, { locale }) },
		];
	if (question.type === "choice")
		return Object.entries(question.criteria).map(([value, label]) => ({
			value: value as Pick,
			label,
		}));
	return question.criteria.map((label, value) => ({
		value: value as Pick,
		label,
	}));
};

function answerFor(key: string, question: DecisionQuestion): AskAnswer | null {
	const text = texts[key]?.trim() || undefined;
	const pick = picks[key];
	if (pick === undefined) return text ? { type: "text", text } : null;
	const note = text ? { text } : {};
	if (question.type === "noul")
		return { type: "noul", noul: pick as boolean, ...note };
	if (question.type === "choice")
		return { type: "choice", choice: pick as string, ...note };
	return { type: "score", score: pick as number, ...note };
}

const settledElsewhere = (cause: unknown) =>
	cause instanceof HttpError && (cause.status === 409 || cause.status === 410);

async function run(kind: "answer" | "cancel" | "retry") {
	if (busy) return;
	busy = kind;
	error = "";
	const session = sdk.space(ask.spaceId).session(ask.sessionId);
	try {
		if (kind === "cancel") {
			await session.cancelAsk(ask.id);
			if (heldText) insertComposerSnippet(heldText, { focus: true });
			onsettled();
			return;
		}
		if (kind === "retry") {
			await session.answerAsk(ask.id, ask.answers ?? {});
			onsettled();
			return;
		}
		const answers: Record<string, AskAnswer> = {};
		for (const [key, question] of entries) {
			const answer = answerFor(key, question);
			if (answer) answers[key] = answer;
		}
		await session.answerAsk(ask.id, answers);
		onsettled();
	} catch (cause) {
		if (settledElsewhere(cause)) onsettled();
		else error = cause instanceof Error ? cause.message : String(cause);
	} finally {
		busy = null;
	}
}

function pick(key: string, value: Pick) {
	picks[key] = value;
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
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex flex-col gap-3" {onkeydown}>
	{#if stalled}
		{#if ask.answers}
			<AskAnswerRecord record={{ id: ask.id, title: null, questions: ask.questions, answers: ask.answers }} />
		{/if}
		<p class="break-words text-[12px] text-warning-soft" role="status">
			{ask.continuation.status === "blocked" ? m.ask_stalled_blocked({}, { locale }) : m.ask_stalled_failed({}, { locale })}{ask.continuation.error ? ` ${ask.continuation.error}` : ""}
		</p>
		{#if heldText}
			<p class="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-md bg-bg-hover px-2.5 py-1.5 text-[13px] text-text-secondary">{heldText}</p>
		{/if}
		{#if ask.canRetry}
			<div class="flex flex-wrap items-center gap-2">
				{#if ask.continuation.status === "failed"}
					<button type="button" class="primary-key min-h-9 px-3" disabled={busy !== null} aria-busy={busy === "retry"} onclick={() => void run("retry")}>{m.ask_retry({}, { locale })}</button>
				{/if}
				<button type="button" class="secondary-key min-h-9 px-3" disabled={busy !== null} aria-busy={busy === "cancel"} onclick={() => void run("cancel")}>
					{heldText ? m.ask_restore({}, { locale }) : m.ask_dismiss({}, { locale })}
				</button>
			</div>
		{/if}
	{:else}
	{#if ask.held}
		<div class="flex flex-col gap-1">
			<p class="text-[12px] text-text-tertiary">{m.ask_held({}, { locale })}</p>
			{#if heldText}
				<p class="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-md bg-bg-hover px-2.5 py-1.5 text-[13px] text-text-secondary">{heldText}</p>
			{/if}
		</div>
	{/if}
	{#if typeof ask.state === "string"}
		<p class="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[13px] text-text-secondary">{ask.state}</p>
	{:else if Array.isArray(ask.state)}
		<div class="flex max-h-48 flex-wrap gap-2 overflow-auto">
			{#each ask.state as item, index (index)}
				{@const url = imageUrl(item)}
				{#if url}
					<a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" class="h-20 rounded-md object-cover" loading="lazy" /></a>
				{:else}
					<p class="w-full whitespace-pre-wrap break-words text-[13px] text-text-secondary">{display(item)}</p>
				{/if}
			{/each}
		</div>
	{:else if ask.state}
		<dl class="grid max-h-40 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 overflow-auto text-[12px]">
			{#each Object.entries(ask.state) as [key, value] (key)}
				<dt class="text-text-tertiary">{key}</dt>
				<dd class="min-w-0 break-words text-text-secondary">{display(value)}</dd>
			{/each}
		</dl>
	{/if}

	{#each entries as [key, question] (key)}
		<fieldset class="flex flex-col gap-1.5" disabled={!ask.canAnswer || busy !== null}>
			<legend class="mb-1.5 text-[13px] text-text-primary">{question.instructions}</legend>
			<div class="flex flex-wrap gap-1.5">
				{#each options(question) as option (option.value)}
					<button
						type="button"
						class="{picks[key] === option.value ? 'primary-key' : 'secondary-key'} min-h-8 px-3"
						aria-pressed={picks[key] === option.value}
						onclick={() => pick(key, option.value)}
					>{option.label}</button>
				{/each}
				{#if ask.canAnswer && !writing[key]}
					<button type="button" class="secondary-key min-h-8 px-3 text-text-tertiary" onclick={() => (writing[key] = true)}>{m.ask_other({}, { locale })}</button>
				{/if}
			</div>
			{#if writing[key]}
				<!-- svelte-ignore a11y_autofocus -->
				<textarea
					class="min-h-16 w-full resize-y rounded-md border border-border-subtle bg-bg-surface px-2.5 py-1.5 text-[13px] text-text-primary placeholder:text-text-placeholder focus:outline-2 focus:outline-brand/60"
					maxlength={4000}
					autofocus
					placeholder={key in picks ? m.ask_note_placeholder({}, { locale }) : m.ask_other_placeholder({}, { locale })}
					bind:value={texts[key]}
				></textarea>
			{/if}
		</fieldset>
	{/each}

	{#if ask.canAnswer}
		<div class="flex flex-wrap items-center gap-2">
			{#if !instant}
				<button type="button" class="primary-key min-h-9 px-3" disabled={!complete || busy !== null} aria-busy={busy === "answer"} onclick={() => void run("answer")}>{m.ask_submit({}, { locale })}</button>
			{/if}
			<button type="button" class="secondary-key min-h-9 px-3" disabled={busy !== null} aria-busy={busy === "cancel"} onclick={() => void run("cancel")}>
				{ask.held ? m.ask_dont_send({}, { locale }) : m.ask_dismiss({}, { locale })}
			</button>
		</div>
	{:else}
		<p class="text-[12px] text-text-tertiary" role="status">{m.ask_waiting({}, { locale })}</p>
	{/if}
	{/if}
	{#if error}<p role="alert" class="break-words text-[12px] text-error-soft">{error}</p>{/if}
</div>
