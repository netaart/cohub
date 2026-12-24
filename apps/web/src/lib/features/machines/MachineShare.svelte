<script lang="ts">
import type { Machine, MachineUser } from "@neta-art/cohub";
import { X } from "lucide-svelte";
import Dialog from "#lib/components/Dialog.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { machineUserLabel } from "./format.ts";

const {
	machine,
	locale,
	open,
	onclose,
}: {
	machine: Machine;
	locale: Locale;
	open: boolean;
	onclose: () => void;
} = $props();
const id = $props.id();

let username = $state("");
/** `share`, or the ID of a user whose grant is ending. */
let busy = $state<string | null>(null);
let error = $state<string | null>(null);

const ownerUsername = $derived(authStore.profile?.username ?? null);

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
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
	error = null;
	try {
		const result = await sdk.machines.share(machine.name, handle);
		account.machines.update(() => result);
		username = "";
	} catch (caught) {
		error = failure(caught, m.machines_share_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function unshare(user: MachineUser) {
	busy = user.id;
	error = null;
	try {
		const result = await sdk.machines.unshare(machine.name, user.id);
		account.machines.update(() => result);
	} catch (caught) {
		error = failure(caught, m.machines_unshare_failed({}, { locale }));
	} finally {
		busy = null;
	}
}
</script>

<Dialog {open} onClose={onclose} title={m.machines_share({}, { locale })} maxWidth="440px">
	<div class="p-4">
		{#if ownerUsername}
			<form method="post" onsubmit={share}>
				<label for="{id}-user" class="block text-[12px] text-text-secondary">{m.machines_share_username({}, { locale })}</label>
				<div class="mt-1.5 flex gap-2">
					<input id="{id}-user" bind:value={username} autocomplete="off" autocapitalize="none" spellcheck="false" class="h-10 flex-1 min-w-0 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px]" />
					<button type="submit" class="primary-key h-10 shrink-0 px-3 text-[12px] sm:h-8" disabled={!username.trim() || busy === "share"}>
						{#if busy === "share"}<Spinner class="text-[12px]" />{/if}{m.machines_share({}, { locale })}
					</button>
				</div>
			</form>
			<p class="mt-2 text-[12px] leading-5 break-words text-text-tertiary">{m.machines_share_hint({ name: `${ownerUsername}/${machine.name}` }, { locale })}</p>
		{:else}
			<p class="text-[12px] leading-5 text-text-tertiary">{m.machines_set_username({}, { locale })}</p>
		{/if}
		{#if error}<p role="alert" class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
		{#if machine.grants.length > 0}
			<ul class="mt-3 border-t border-border-subtle pt-2">
				{#each machine.grants as grant (grant.user.id)}
					{@const label = m.machines_unshare({ user: machineUserLabel(grant.user) }, { locale })}
					<li class="flex min-h-11 items-center gap-2 sm:min-h-10">
						<UserAvatar name={grant.user.displayName} avatarUrl={grant.user.avatarUrl} seed={grant.user.id} size="xs" />
						<span class="min-w-0 flex-1 truncate text-[13px] text-text-primary">{machineUserLabel(grant.user)}</span>
						<button type="button" class="tool-key is-danger [--tool-key-size:40px] sm:[--tool-key-size:32px]" disabled={busy === grant.user.id} aria-label={label} title={label} onclick={() => void unshare(grant.user)}>
							{#if busy === grant.user.id}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" aria-hidden="true" />{/if}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</Dialog>
