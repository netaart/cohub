<script lang="ts">
import {
	MACHINE_NAME_PATTERN,
	type Machine,
	type MachineUser,
} from "@neta-art/cohub";
import { Trash2, X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import CopyCommand from "./CopyCommand.svelte";
import { machineUserLabel } from "./format.ts";
import MachineDisplay from "./MachineDisplay.svelte";
import MachinePorts from "./MachinePorts.svelte";
import MachineRuns from "./MachineRuns.svelte";
import MachineSpaces from "./MachineSpaces.svelte";
import MachineTransfer from "./MachineTransfer.svelte";
import ServeFolder from "./ServeFolder.svelte";

const { machine, locale }: { machine: Machine; locale: Locale } = $props();

let renaming = $state(false);
let picking = $state(false);
let sharing = $state(false);
let draft = $state("");
let username = $state("");
/** `rename`, `remove`, `share`, or the ID of a user whose grant is ending. */
let busy = $state<string | null>(null);
let error = $state<string | null>(null);
let shareError = $state<string | null>(null);

const ownerUsername = $derived(authStore.profile?.username ?? null);

const draftValid = $derived(MACHINE_NAME_PATTERN.test(draft));
const details = $derived(
	[machine.hostname, `${machine.os}/${machine.arch}`]
		.filter(Boolean)
		.join(" · "),
);
const presence = $derived(
	machine.online
		? null
		: machine.lastSeenAt
			? m.machines_last_seen(
					{ time: formatTimeAgo(machine.lastSeenAt, locale) },
					{ locale },
				)
			: m.machines_never_connected({}, { locale }),
);

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

function startRename() {
	draft = machine.name;
	error = null;
	renaming = true;
}

async function rename(event: SubmitEvent) {
	event.preventDefault();
	if (draft === machine.name) {
		renaming = false;
		return;
	}
	if (!draftValid) return;
	busy = "rename";
	error = null;
	try {
		const result = await sdk.machines.rename(machine.name, draft);
		account.machines.update(() => result);
		renaming = false;
	} catch (caught) {
		error = failure(caught, m.machines_rename_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function share(event: SubmitEvent) {
	event.preventDefault();
	const handle = username.trim().replace(/^@/, "");
	if (!handle) return;
	const user = `@${handle}`;
	if (
		!confirm(m.machines_share_confirm({ user, name: machine.name }, { locale }))
	)
		return;
	busy = "share";
	shareError = null;
	try {
		const result = await sdk.machines.share(machine.name, handle);
		account.machines.update(() => result);
		username = "";
	} catch (caught) {
		shareError = failure(caught, m.machines_share_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function unshare(user: MachineUser) {
	busy = user.id;
	shareError = null;
	try {
		const result = await sdk.machines.unshare(machine.name, user.id);
		account.machines.update(() => result);
	} catch (caught) {
		shareError = failure(caught, m.machines_unshare_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function remove() {
	if (!confirm(m.machines_remove_confirm({ name: machine.name }, { locale })))
		return;
	busy = "remove";
	try {
		const result = await sdk.machines.remove(machine.name);
		account.machines.update(() => result);
	} catch (caught) {
		alert(failure(caught, m.machines_remove_failed({}, { locale })));
	} finally {
		busy = null;
	}
}
</script>

<li class="py-4">
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			{#if renaming}
				<form class="flex flex-wrap items-center gap-2" onsubmit={rename}>
					<input
						bind:value={draft}
						aria-label={m.machines_name({}, { locale })}
						aria-invalid={!draftValid}
						maxlength="63"
						autocomplete="off"
						spellcheck="false"
						class="h-10 min-w-0 flex-1 rounded-[5px] border bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors focus:border-brand/40 sm:h-8 sm:max-w-64 sm:text-[13px] {draftValid ? 'border-border-subtle' : 'border-error-soft/50'}"
					/>
					<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={!draftValid || busy === "rename"}>
						{#if busy === "rename"}<Spinner class="text-[12px]" />{/if}{m.common_save({}, { locale })}
					</button>
					<button type="button" class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary sm:h-8" onclick={() => (renaming = false)}>{m.common_cancel({}, { locale })}</button>
				</form>
				<p class="mt-1 text-[11px] leading-4 {draftValid ? 'text-text-placeholder' : 'text-error-soft'}">{m.machines_name_hint({}, { locale })}</p>
			{:else}
				<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
					<span class="truncate font-mono text-[13px] font-medium text-text-primary">{machine.name}</span>
					{#if machine.online}
						<span class="tag" data-tone="success">{m.machines_online({}, { locale })}</span>
					{:else}
						<span class="tag">{m.machines_offline({}, { locale })}</span>
					{/if}
				</div>
			{/if}
			<p class="mt-0.5 truncate text-[12px] text-text-tertiary" title={details}>{details}{presence ? ` · ${presence}` : ""}</p>
			{#if error}<p class="mt-1 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
		</div>
		{#if !renaming}
			<div class="flex shrink-0 items-center gap-1">
				<button
					type="button"
					class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 sm:h-8"
					aria-expanded={sharing}
					onclick={() => (sharing = !sharing)}
				>{machine.grants.length > 0 ? m.machines_shared_count({ count: machine.grants.length }, { locale }) : m.machines_share({}, { locale })}</button>
				<button
					type="button"
					class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 sm:h-8"
					onclick={startRename}
				>{m.common_rename({}, { locale })}</button>
				<button
					type="button"
					class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-50 sm:h-8 sm:w-8"
					aria-label={m.machines_remove({ name: machine.name }, { locale })}
					title={m.machines_remove({ name: machine.name }, { locale })}
					disabled={busy === "remove"}
					onclick={() => void remove()}
				>
					{#if busy === "remove"}<Spinner class="text-[12px]" />{:else}<Trash2 class="h-4 w-4" aria-hidden="true" />{/if}
				</button>
			</div>
		{/if}
	</div>

	{#if sharing}
		<div class="mt-3 rounded-md border border-border-subtle bg-bg-surface p-3">
			{#if machine.grants.length > 0}
				<ul class="space-y-1">
					{#each machine.grants as grant (grant.user.id)}
						<li class="flex min-h-8 items-center gap-2">
							<UserAvatar name={grant.user.displayName} avatarUrl={grant.user.avatarUrl} seed={grant.user.id} size="xs" />
							<span class="min-w-0 flex-1 truncate text-[12px] text-text-primary">{machineUserLabel(grant.user)}</span>
							<button
								type="button"
								class="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
								disabled={busy === grant.user.id}
								aria-label={m.machines_unshare({ user: machineUserLabel(grant.user) }, { locale })}
								title={m.machines_unshare({ user: machineUserLabel(grant.user) }, { locale })}
								onclick={() => void unshare(grant.user)}
							>
								{#if busy === grant.user.id}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" />{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if ownerUsername}
				<form class="flex gap-2 {machine.grants.length > 0 ? 'mt-3' : ''}" onsubmit={share}>
					<input
						bind:value={username}
						aria-label={m.machines_share_username({}, { locale })}
						placeholder={m.machines_share_username({}, { locale })}
						autocomplete="off"
						spellcheck="false"
						class="h-10 min-w-0 flex-1 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/40 sm:h-8 sm:text-[13px]"
					/>
					<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={!username.trim() || busy === "share"}>
						{#if busy === "share"}<Spinner class="text-[12px]" />{/if}{m.machines_share({}, { locale })}
					</button>
				</form>
				<p class="mt-1.5 text-[11px] leading-4 text-text-placeholder">{m.machines_share_hint({ name: `${ownerUsername}/${machine.name}` }, { locale })}</p>
			{:else}
				<p class="text-[12px] text-text-tertiary">{m.machines_set_username({}, { locale })}</p>
			{/if}
			{#if shareError}<p class="mt-2 text-[12px] leading-5 text-error-soft break-words">{shareError}</p>{/if}
		</div>
	{/if}

	{#if machine.spaces.length > 0}
		<MachineSpaces {machine} {locale} />
	{:else}
		<p class="mt-3 text-[12px] text-text-tertiary">{m.machines_no_spaces({}, { locale })}</p>
		<div class="mt-1.5 max-w-md"><CopyCommand command="cohub machine serve <folder>" {locale} /></div>
	{/if}

	{#if machine.online}
		<div class="mt-3 flex flex-wrap items-center gap-1.5">
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-expanded={picking} onclick={() => (picking = !picking)}>{m.machines_serve_folder({}, { locale })}</button>
			<MachineTransfer {machine} {locale} />
			<MachinePorts name={machine.name} {locale} />
			<MachineDisplay {machine} {locale} />
		</div>
		{#if picking}
			<ServeFolder {machine} {locale} onclose={() => (picking = false)} />
		{/if}
	{/if}

	<MachineRuns {machine} {locale} />
</li>
