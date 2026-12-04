<script lang="ts">
import {
	BYOK_USAGE_WINDOW_DAYS,
	type ByokProvider,
	type ByokUser,
} from "@neta-art/cohub";
import { Trash2, X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UsageLimitsMeter from "#lib/components/UsageLimitsMeter.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { formatCompactNumber, formatResetTime } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import { byokUserLabel } from "./format.ts";

const {
	provider,
	kindLabel,
	locale,
	signingIn,
	onSignIn,
}: {
	provider: ByokProvider;
	kindLabel: string;
	locale: Locale;
	signingIn: boolean;
	onSignIn: () => void;
} = $props();

let open = $state(false);
let username = $state("");
let busy = $state<string | null>(null);
let error = $state<string | null>(null);

const active = $derived(provider.status === "active");
const ownerUsername = $derived(authStore.profile?.username ?? null);
const details = $derived(
	[kindLabel, provider.account, provider.plan].filter(Boolean).join(" · "),
);
/** You, then everyone it's shared with, then former grantees who still have usage in the window. */
const people = $derived.by(() => {
	const usage = new Map(provider.usage.map((item) => [item.user.id, item]));
	const granted = new Set(provider.grants.map((grant) => grant.user.id));
	const row = (user: ByokUser, kind: "self" | "grantee" | "former") => ({
		user,
		kind,
		requests: usage.get(user.id)?.requests ?? 0,
		tokens: usage.get(user.id)?.totalTokens ?? 0,
	});
	const self = authStore.userUuid ? usage.get(authStore.userUuid) : undefined;
	return [
		...(self ? [row(self.user, "self")] : []),
		...provider.grants.map((grant) => row(grant.user, "grantee")),
		...provider.usage
			.filter(
				(item) =>
					item.user.id !== authStore.userUuid && !granted.has(item.user.id),
			)
			.map((item) => row(item.user, "former")),
	];
});

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

async function share(event: SubmitEvent) {
	event.preventDefault();
	const handle = username.trim().replace(/^@/, "");
	if (!handle) return;
	busy = "share";
	error = null;
	try {
		const result = await sdk.byok.share(provider.name, handle);
		account.byok.update(() => result);
		username = "";
	} catch (caught) {
		error = failure(caught, m.byok_share_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function unshare(user: ByokUser) {
	busy = user.id;
	error = null;
	try {
		const result = await sdk.byok.unshare(provider.name, user.id);
		account.byok.update(() => result);
	} catch (caught) {
		error = failure(caught, m.byok_unshare_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function remove() {
	if (!confirm(m.byok_remove_confirm({ name: provider.name }, { locale })))
		return;
	busy = "remove";
	try {
		const result = await sdk.byok.remove(provider.name);
		account.byok.update(() => result);
	} catch (caught) {
		alert(failure(caught, m.byok_remove_failed({}, { locale })));
	} finally {
		busy = null;
	}
}
</script>

<li class="py-4">
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<span class="truncate font-mono text-[13px] font-medium text-text-primary">{ownerUsername ? `${ownerUsername}/${provider.name}` : provider.name}</span>
				{#if !active}
					<span class="tag" data-tone="warning">{m.byok_status_needs_reauth({}, { locale })}</span>
				{:else if provider.cooldownUntil}
					<span class="tag" data-tone="warning">{m.byok_status_cooldown({ time: formatResetTime(provider.cooldownUntil, locale) }, { locale })}</span>
				{:else}
					<span class="tag" data-tone="success">{m.byok_status_active({}, { locale })}</span>
				{/if}
			</div>
			<p class="mt-0.5 truncate text-[12px] text-text-tertiary">{details}</p>
			<p class="mt-1 truncate font-mono text-[11px] text-text-placeholder" title={provider.models.map((model) => model.id).join(", ")}>
				{m.byok_models({ count: provider.models.length }, { locale })} · {provider.models.map((model) => model.id).join(", ")}
			</p>
			{#if active && provider.limits?.windows.length}
				<div class="mt-2.5 max-w-[360px]"><UsageLimitsMeter limits={[provider.limits]} {locale} /></div>
			{/if}
			{#if !active && provider.error}
				<p class="mt-1 line-clamp-2 text-[11px] leading-4 text-error-soft" title={provider.error}>{provider.error}</p>
			{/if}
		</div>
		<div class="flex shrink-0 items-center gap-1">
			{#if !active}
				<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={signingIn} onclick={onSignIn}>{m.byok_sign_in({}, { locale })}</button>
			{/if}
			<button
				type="button"
				class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 sm:h-8"
				aria-expanded={open}
				onclick={() => (open = !open)}
			>
				{provider.grants.length > 0 ? m.byok_shared_count({ count: provider.grants.length }, { locale }) : m.byok_share({}, { locale })}
			</button>
			<button
				type="button"
				class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
				disabled={busy === "remove"}
				aria-label={m.byok_remove({ name: provider.name }, { locale })}
				title={m.byok_remove({ name: provider.name }, { locale })}
				onclick={() => void remove()}
			>
				{#if busy === "remove"}<Spinner class="text-[14px]" />{:else}<Trash2 class="h-4 w-4" />{/if}
			</button>
		</div>
	</div>

	{#if open}
		<div class="mt-3 rounded-md border border-border-subtle bg-bg-surface p-3">
			<p class="text-[11px] text-text-tertiary">{m.byok_usage_heading({ days: BYOK_USAGE_WINDOW_DAYS }, { locale })}</p>
			{#if people.length === 0}
				<p class="mt-1.5 text-[12px] text-text-placeholder">{m.byok_usage_none({}, { locale })}</p>
			{:else}
				<ul class="mt-1.5 space-y-1">
					{#each people as person (person.user.id)}
						<li class="flex min-h-8 items-center gap-2">
							<UserAvatar name={person.user.displayName} avatarUrl={person.user.avatarUrl} seed={person.user.id} size="xs" />
							<span class="min-w-0 flex-1 truncate text-[12px] {person.kind === 'former' ? 'text-text-tertiary' : 'text-text-primary'}">
								{person.kind === "self" ? m.byok_you({}, { locale }) : byokUserLabel(person.user)}
							</span>
							<span class="shrink-0 text-[11px] text-text-tertiary tabular-nums">
								{m.byok_usage_line({ requests: formatCompactNumber(person.requests, locale), tokens: formatCompactNumber(person.tokens, locale) }, { locale })}
							</span>
							{#if person.kind === "grantee"}
								<button
									type="button"
									class="flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40"
									disabled={busy === person.user.id}
									aria-label={m.byok_unshare({ user: byokUserLabel(person.user) }, { locale })}
									title={m.byok_unshare({ user: byokUserLabel(person.user) }, { locale })}
									onclick={() => void unshare(person.user)}
								>
									{#if busy === person.user.id}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" />{/if}
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}

			{#if ownerUsername}
				<form class="mt-3 flex gap-2" onsubmit={share}>
					<input
						bind:value={username}
						aria-label={m.byok_share_username({}, { locale })}
						placeholder={m.byok_share_username({}, { locale })}
						autocomplete="off"
						spellcheck="false"
						class="h-10 min-w-0 flex-1 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/40 sm:h-8 sm:text-[13px]"
					/>
					<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={!username.trim() || busy === "share"}>
						{#if busy === "share"}<Spinner class="text-[12px]" />{/if}{m.byok_share({}, { locale })}
					</button>
				</form>
				<p class="mt-1.5 text-[11px] leading-4 text-text-placeholder">{m.byok_share_hint({ name: `${ownerUsername}/${provider.name}` }, { locale })}</p>
			{:else}
				<p class="mt-3 text-[12px] text-text-tertiary">{m.byok_set_username({}, { locale })}</p>
			{/if}
			{#if error}<p class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
		</div>
	{/if}
</li>
