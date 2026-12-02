<script lang="ts">
import {
	BYOK_PROVIDER_NAME_PATTERN,
	type ByokLoginMethod,
	type ByokProviderKind,
	type ByokProviderKindInfo,
} from "@neta-art/cohub";
import { Check, Copy, ExternalLink } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { byokLogin } from "#lib/features/settings/byok-login.svelte.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { authStore } from "#lib/stores/auth.svelte.ts";

const {
	kinds,
	takenNames,
	locale,
}: {
	kinds: ByokProviderKindInfo[];
	takenNames: string[];
	locale: Locale;
} = $props();

let kindChoice = $state<ByokProviderKind | null>(null);
let nameDraft = $state<string | null>(null);
let copied = $state(false);
let address = $state("");

const kind = $derived(
	kinds.find((item) => item.kind === kindChoice) ?? kinds[0] ?? null,
);
const name = $derived(nameDraft ?? suggestName(kind?.defaultName ?? ""));
const nameValid = $derived(BYOK_PROVIDER_NAME_PATTERN.test(name));
const nameTaken = $derived(takenNames.includes(name));
const ownerUsername = $derived(authStore.profile?.username ?? null);
const target = $derived(byokLogin.target);
const login = $derived(byokLogin.login);

function suggestName(base: string) {
	if (!base || !takenNames.includes(base)) return base;
	let index = 2;
	while (takenNames.includes(`${base}-${index}`)) index += 1;
	return `${base}-${index}`;
}

function kindLabel(value: ByokProviderKind) {
	return kinds.find((item) => item.kind === value)?.label ?? value;
}

function connect(event: SubmitEvent) {
	event.preventDefault();
	if (!kind || !nameValid || nameTaken) return;
	const input = { kind: kind.kind, name };
	nameDraft = null;
	void byokLogin.start(input, m.byok_start_failed({}, { locale }));
}

function useMethod(method: ByokLoginMethod) {
	if (!target) return;
	address = "";
	void byokLogin.start(
		{ ...target, method },
		m.byok_start_failed({}, { locale }),
	);
}

function submitAddress(event: SubmitEvent) {
	event.preventDefault();
	const value = address.trim();
	if (value)
		void byokLogin.complete(value, m.byok_login_failed({}, { locale }));
}

async function copyCode(code: string) {
	await navigator.clipboard.writeText(code).catch(() => undefined);
	copied = true;
	setTimeout(() => (copied = false), 1500);
}
</script>

	<section class="py-6" aria-live="polite">
		<h2 class="text-[13px] font-medium text-text-primary">{m.byok_connect_heading({}, { locale })}</h2>

		{#if target}
			<div class="mt-3 rounded-md border border-border-subtle bg-bg-surface p-4">
				<p class="font-mono text-[12px] text-text-secondary">{ownerUsername}/{target.name} · {kindLabel(target.kind)}</p>
				{#if !login || login.state === "starting"}
					<p class="mt-3 flex items-center gap-2 text-[12px] text-text-tertiary"><Spinner class="text-[12px]" />{m.byok_login_starting({}, { locale })}</p>
				{:else if login.state === "waiting" && login.userCode && login.verificationUri}
					<p class="mt-3 text-[12px] text-text-tertiary">{m.byok_login_code({}, { locale })}</p>
					<div class="mt-1.5 flex items-center gap-2">
						<span class="select-all font-mono text-[24px] font-semibold tracking-[0.12em] text-text-primary tabular-nums">{login.userCode}</span>
						<button
							type="button"
							class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 sm:h-8 sm:w-8"
							aria-label={copied ? m.byok_login_copied({}, { locale }) : m.byok_login_copy({}, { locale })}
							title={copied ? m.byok_login_copied({}, { locale }) : m.byok_login_copy({}, { locale })}
							onclick={() => void copyCode(login.userCode ?? "")}
						>
							{#if copied}<Check class="h-4 w-4 text-text-secondary" />{:else}<Copy class="h-4 w-4" />{/if}
						</button>
					</div>
					<div class="mt-4 flex flex-wrap items-center gap-2">
						<a class="primary-key h-10 px-3 text-[12px] sm:h-8" href={login.verificationUri} target="_blank" rel="noopener noreferrer">
							<ExternalLink class="h-3.5 w-3.5" />{m.byok_login_open({}, { locale })}
						</a>
						<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => void byokLogin.cancel(m.byok_cancel_failed({}, { locale }))}>{m.common_cancel({}, { locale })}</button>
						<span class="flex items-center gap-2 text-[12px] text-text-tertiary sm:ml-auto"><Spinner class="text-[12px]" />{m.byok_login_waiting({}, { locale })}</span>
					</div>
					<button type="button" class="mt-2 min-h-8 self-start text-[12px] text-text-tertiary underline-offset-2 transition-colors hover:text-text-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50" onclick={() => useMethod("callback")}>{m.byok_login_use_link({}, { locale })}</button>
				{:else if login.state === "waiting" && login.authorizationUrl}
					<a class="primary-key mt-3 h-10 w-fit px-3 text-[12px] sm:h-8" href={login.authorizationUrl} target="_blank" rel="noopener noreferrer">
						<ExternalLink class="h-3.5 w-3.5" />{m.byok_login_open({}, { locale })}
					</a>
					<p class="mt-3 max-w-lg text-[12px] leading-5 text-text-tertiary">{m.byok_login_link_step({}, { locale })}</p>
					<form class="mt-2 flex gap-2" onsubmit={submitAddress}>
						<input
							bind:value={address}
							aria-label={m.byok_login_link_address({}, { locale })}
							aria-invalid={Boolean(byokLogin.addressError)}
							placeholder="http://localhost:1455/auth/callback?code=…"
							autocomplete="off"
							spellcheck="false"
							class="h-10 min-w-0 flex-1 rounded-[5px] border bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/40 sm:h-8 sm:text-[12px] {byokLogin.addressError ? 'border-error-soft/50' : 'border-border-subtle'}"
						/>
						<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={!address.trim() || byokLogin.completing}>
							{#if byokLogin.completing}<Spinner class="text-[12px]" />{/if}{m.byok_login_link_submit({}, { locale })}
						</button>
					</form>
					{#if byokLogin.addressError}<p class="mt-1.5 text-[12px] leading-5 text-error-soft break-words">{byokLogin.addressError}</p>{/if}
					<div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
						<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => void byokLogin.cancel(m.byok_cancel_failed({}, { locale }))}>{m.common_cancel({}, { locale })}</button>
						<button type="button" class="min-h-8 self-start text-[12px] text-text-tertiary underline-offset-2 transition-colors hover:text-text-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50" onclick={() => useMethod("device")}>{m.byok_login_use_code({}, { locale })}</button>
					</div>
				{:else}
					<p class="mt-3 text-[12px] font-medium text-error-soft">{m.byok_login_failed({}, { locale })}</p>
					{#if login.error}<p class="mt-0.5 text-[12px] leading-5 text-error-soft break-words">{login.error}</p>{/if}
					<div class="mt-4 flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="primary-key h-10 px-3 text-[12px] sm:h-8"
							onclick={() => void byokLogin.start(target, m.byok_start_failed({}, { locale }))}
						>{m.common_retry({}, { locale })}</button>
						<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => byokLogin.dismiss()}>{m.common_close({}, { locale })}</button>
						{#if login.method === "device"}
							<button type="button" class="min-h-8 self-start text-[12px] text-text-tertiary underline-offset-2 transition-colors hover:text-text-secondary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50" onclick={() => useMethod("callback")}>{m.byok_login_use_link({}, { locale })}</button>
						{/if}
					</div>
				{/if}
				{#if byokLogin.cancelError}<p class="mt-2 text-[12px] leading-5 text-error-soft break-words">{byokLogin.cancelError}</p>{/if}
			</div>
		{:else if kind && !ownerUsername}
			<p class="mt-3 text-[12px] text-text-tertiary">{m.byok_set_username({}, { locale })}</p>
		{:else if kind}
			<form class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start" onsubmit={connect}>
				<label class="flex min-w-0 flex-col gap-1.5 sm:w-52">
					<span class="text-[12px] text-text-tertiary">{m.byok_kind({}, { locale })}</span>
					{#if kinds.length > 1}
						<select
							value={kind.kind}
							onchange={(event) => (kindChoice = event.currentTarget.value as ByokProviderKind)}
							class="h-10 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary focus:border-brand/40 focus:outline-none sm:h-8 sm:text-[13px]"
						>
							{#each kinds as item (item.kind)}<option value={item.kind}>{item.label}</option>{/each}
						</select>
					{:else}
						<span class="flex h-10 items-center text-[13px] text-text-primary sm:h-8">{kind.label}</span>
					{/if}
				</label>
				<label class="flex min-w-0 flex-1 flex-col gap-1.5">
					<span class="text-[12px] text-text-tertiary">{m.byok_name({}, { locale })}</span>
					<span class="flex h-10 min-w-0 items-center rounded-[5px] border bg-bg-input font-mono text-[16px] transition-colors focus-within:border-brand/40 sm:h-8 sm:text-[13px] {nameValid && !nameTaken ? 'border-border-subtle' : 'border-error-soft/50'}">
						<span class="shrink-0 pl-2.5 text-text-tertiary">{ownerUsername}/</span>
						<input
							value={name}
							oninput={(event) => (nameDraft = event.currentTarget.value.trim().toLowerCase())}
							maxlength="32"
							autocomplete="off"
							spellcheck="false"
							aria-invalid={!nameValid || nameTaken}
							class="h-full min-w-0 flex-1 bg-transparent pr-2.5 text-text-primary outline-none placeholder:text-text-placeholder"
						/>
					</span>
					<span class="text-[11px] leading-4 {nameTaken ? 'text-error-soft' : 'text-text-placeholder'}">
						{nameTaken ? m.byok_name_taken({ name }, { locale }) : m.byok_name_hint({}, { locale })}
					</span>
				</label>
				<button
					type="submit"
					class="primary-key h-10 px-4 text-[12px] sm:mt-[22px] sm:h-8"
					disabled={!nameValid || nameTaken}
				>{m.byok_connect({}, { locale })}
				</button>
			</form>
			{#if byokLogin.error}
				<p class="mt-3 text-[12px] leading-5 text-error-soft break-words">{byokLogin.error}</p>
			{/if}
		{/if}
	</section>
