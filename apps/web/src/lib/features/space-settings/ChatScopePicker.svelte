<script lang="ts">
import type { ConnectionChat } from "@neta-art/cohub";
import { X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { formatCompactAbsoluteTime } from "#lib/time-format.ts";
import { scopeProblemText } from "./space-channel-copy.ts";
import {
	parseChatIds,
	type ScopeDraft,
	type ScopeProblem,
} from "./space-channels.ts";

let {
	id,
	connectionId,
	spaceId,
	scope = $bindable(),
	problem = null,
	repositories = false,
	mailboxes = false,
	disabled = false,
	locale,
}: {
	id: string;
	connectionId: string;
	spaceId: string;
	scope: ScopeDraft;
	problem?: ScopeProblem | null;
	repositories?: boolean;
	mailboxes?: boolean;
	disabled?: boolean;
	locale: Locale;
} = $props();

const cache = new Map<string, ConnectionChat[]>();
let chats = $state.raw<ConnectionChat[] | null>(null);
let entry = $state("");
let entryInput = $state<HTMLInputElement | null>(null);

const selected = $derived(parseChatIds(scope.chats));
const known = $derived(new Set((chats ?? []).map((chat) => chat.id)));
const extra = $derived(selected.filter((chat) => !known.has(chat)));

$effect(() => {
	if (scope.every) return;
	const connection = connectionId;
	chats = cache.get(connection) ?? null;
	let current = true;
	sdk.connections
		.chats(connection)
		.then((next) => {
			cache.set(connection, next);
			if (current) chats = next;
		})
		.catch(() => {
			if (current) chats ??= [];
		});
	return () => {
		current = false;
	};
});

export function focusChats() {
	entryInput?.focus();
}

function setSelected(ids: string[]) {
	scope.chats = [...new Set(ids)].join("\n");
}

function toggle(chat: string, on: boolean) {
	setSelected(
		on ? [...selected, chat] : selected.filter((item) => item !== chat),
	);
}

function commitEntry() {
	const ids = parseChatIds(
		repositories || mailboxes ? entry.toLowerCase() : entry,
	);
	if (ids.length === 0) return;
	setSelected([...selected, ...ids]);
	entry = "";
}

const takenElsewhere = (chat: ConnectionChat) =>
	chat.space && chat.space.id !== spaceId ? chat.space : null;
</script>

<fieldset {disabled} class="min-w-0">
	<legend class="text-[13px] text-text-primary">{mailboxes ? m.connections_mailboxes({}, { locale }) : repositories ? m.connections_repos({}, { locale }) : m.space_channel_chats({}, { locale })}</legend>
	{#if !mailboxes}
	<div class="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-[12px] text-text-secondary">
		<label class="inline-flex min-h-6 items-center gap-2">
			<input type="radio" name="{id}-scope" checked={scope.every} onchange={() => (scope.every = true)} />
			{repositories ? m.connections_repos_all({}, { locale }) : m.space_channel_scope_every({}, { locale })}
		</label>
		<label class="inline-flex min-h-6 items-center gap-2">
			<input type="radio" name="{id}-scope" checked={!scope.every} onchange={() => (scope.every = false)} />
			{repositories ? m.connections_repos_some({}, { locale }) : m.space_channel_scope_some({}, { locale })}
		</label>
	</div>

	{/if}
	{#if !scope.every}
		<div class="mt-2 overflow-hidden rounded-[6px] border {problem ? 'border-error-soft/60' : 'border-border-subtle'}">
			{#if chats === null}
				<div class="flex items-center gap-2 px-3 py-3 text-[12px] text-text-tertiary"><Spinner class="text-[12px]" />{mailboxes ? m.connections_mail_loading({}, { locale }) : repositories ? m.connections_repos_loading({}, { locale }) : m.space_channel_chats_loading({}, { locale })}</div>
			{:else if chats.length === 0}
				<p class="px-3 py-3 text-[12px] leading-5 text-text-tertiary">{mailboxes ? m.connections_mail_none({}, { locale }) : repositories ? m.connections_repos_none({}, { locale }) : m.space_channel_chats_none({}, { locale })}</p>
			{:else}
				<ul class="max-h-56 divide-y divide-border-subtle overflow-y-auto">
					{#each chats as chat (chat.id)}
						{@const elsewhere = takenElsewhere(chat)}
						<li>
							<label class="flex min-h-10 items-center gap-2.5 px-3 py-1.5 text-[12px] {elsewhere ? 'opacity-60' : 'cursor-pointer hover:bg-bg-hover'}">
								<input
									type="checkbox"
									checked={selected.includes(chat.id)}
									disabled={elsewhere !== null}
									onchange={(event) => toggle(chat.id, event.currentTarget.checked)}
								/>
								<span class="min-w-0 flex-1">
									<span class="block truncate text-text-primary">{chat.name ?? chat.id}</span>
									<span class="block truncate font-mono text-[11px] text-text-placeholder">{chat.name ? chat.id : ""}</span>
								</span>
								<span class="shrink-0 text-right text-[11px] text-text-tertiary">
									{#if elsewhere}
										{m.space_channel_chat_taken_by({ space: elsewhere.name }, { locale })}
									{:else if chat.direct}
										{m.space_channel_chat_direct({}, { locale })}
									{:else if chat.lastSeenAt}
										{formatCompactAbsoluteTime(chat.lastSeenAt)}
									{/if}
								</span>
							</label>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="flex flex-wrap items-center gap-1.5 border-t border-border-subtle bg-bg-header-alt px-2 py-1.5">
				{#each extra as chat (chat)}
					<span class="inline-flex items-center gap-1 rounded-[4px] bg-bg-hover px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
						{chat}
						<button type="button" class="text-text-tertiary hover:text-text-primary" aria-label={m.space_channel_chat_remove({ chat }, { locale })} onclick={() => toggle(chat, false)}><X class="h-3 w-3" /></button>
					</span>
				{/each}
				<input
					bind:this={entryInput}
					bind:value={entry}
					onkeydown={(event) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						commitEntry();
					}}
					onblur={commitEntry}
					spellcheck="false"
					autocapitalize="off"
					placeholder={mailboxes ? m.connections_mail_entry({}, { locale }) : repositories ? m.connections_repo_entry({}, { locale }) : m.space_channel_chat_ids({}, { locale })}
					aria-label={mailboxes ? m.connections_mail_entry({}, { locale }) : repositories ? m.connections_repo_entry({}, { locale }) : m.space_channel_chat_ids({}, { locale })}
					aria-invalid={problem ? "true" : undefined}
					aria-describedby={problem ? `${id}-scope-problem` : undefined}
					class="h-7 min-w-40 flex-1 bg-transparent px-1 font-mono text-[12px] text-text-primary outline-none placeholder:font-sans placeholder:text-text-placeholder"
				/>
			</div>
		</div>
		{#if problem}
			<p id="{id}-scope-problem" class="mt-1 text-[12px] leading-4 text-error-soft">{mailboxes && problem === "empty" ? m.connections_mail_empty({}, { locale }) : repositories && problem === "empty" ? m.connections_repos_empty({}, { locale }) : scopeProblemText(problem, locale)}</p>
		{/if}
	{/if}
</fieldset>
