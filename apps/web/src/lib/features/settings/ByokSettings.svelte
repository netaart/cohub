<script lang="ts">
import {
	BYOK_PROVIDER_NAME_PATTERN,
	type ByokProvider,
	type ByokProviderKind,
	type ByokProvidersChangedEvent,
} from "@neta-art/cohub";
import { Check, Copy, ExternalLink, Trash2 } from "lucide-svelte";
import { ensureAuth } from "#lib/auth.ts";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { byokLogin } from "#lib/features/settings/byok-login.svelte.ts";
import { onSettingsPageActive } from "#lib/features/settings/page-context.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

const locale = $derived(getLocale());
const providers = $derived(account.byok.data?.providers ?? []);
const kinds = $derived(account.byok.data?.kinds ?? []);
const loadError = $derived(
	account.byok.data
		? ""
		: account.byok.errorMessage(m.byok_load_failed({}, { locale })),
);

let kindChoice = $state<ByokProviderKind | null>(null);
let nameDraft = $state<string | null>(null);
let removing = $state<string | null>(null);
let copied = $state(false);

const kind = $derived(
	kinds.find((item) => item.kind === kindChoice) ?? kinds[0] ?? null,
);
const name = $derived(nameDraft ?? suggestName(kind?.defaultName ?? ""));
const nameValid = $derived(BYOK_PROVIDER_NAME_PATTERN.test(name));
const nameTaken = $derived(providers.some((item) => item.name === name));
const target = $derived(byokLogin.target);
const login = $derived(byokLogin.login);

function suggestName(base: string) {
	const taken = new Set(providers.map((item) => item.name));
	if (!base || !taken.has(base)) return base;
	let index = 2;
	while (taken.has(`${base}-${index}`)) index += 1;
	return `${base}-${index}`;
}

function kindLabel(value: ByokProviderKind) {
	return kinds.find((item) => item.kind === value)?.label ?? value;
}

function details(provider: ByokProvider) {
	return [kindLabel(provider.kind), provider.account, provider.plan]
		.filter(Boolean)
		.join(" · ");
}

async function refresh(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.byok.load(options);
}

onSettingsPageActive(() => void refresh());

$effect(() => {
	const stopEvents = sdk.onUserEvent((event) => {
		if (event.type !== "byok.providers.changed") return;
		const { providers: next } =
			event.payload as ByokProvidersChangedEvent["payload"];
		account.byok.update((data) => ({ ...data, providers: next }));
	});
	const stopGap = syncStatus.onGap(() => void refresh({ force: true }));
	return () => {
		stopEvents();
		stopGap();
	};
});

function connect(event: SubmitEvent) {
	event.preventDefault();
	if (!kind || !nameValid || nameTaken) return;
	nameDraft = null;
	void byokLogin.start(
		{ kind: kind.kind, name },
		m.byok_start_failed({}, { locale }),
	);
}

function signIn(provider: ByokProvider) {
	void byokLogin.start(
		{ kind: provider.kind, name: provider.name },
		m.byok_start_failed({}, { locale }),
	);
}

async function remove(provider: ByokProvider) {
	if (!confirm(m.byok_remove_confirm({ name: provider.name }, { locale })))
		return;
	removing = provider.name;
	try {
		await sdk.byok.remove(provider.name);
		account.byok.update((data) => ({
			...data,
			providers: data.providers.filter((item) => item.name !== provider.name),
		}));
	} catch (error) {
		alert(
			error instanceof Error && error.message
				? error.message
				: m.byok_remove_failed({}, { locale }),
		);
	} finally {
		removing = null;
	}
}

async function copyCode(code: string) {
	await navigator.clipboard.writeText(code).catch(() => undefined);
	copied = true;
	setTimeout(() => (copied = false), 1500);
}
</script>

<div class="flex-1 px-4 py-5 sm:p-6">
	<section class="max-w-2xl">
		<div class="border-b border-border-subtle pb-5">
			<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.page_title_byok({}, { locale })}</h1>
			<p class="mt-1 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.byok_intro({}, { locale })}</p>
		</div>

		{#if account.byok.loading}
			<div class="mt-5 space-y-2" aria-hidden="true">
				<div class="h-16 rounded-md bg-bg-hover-strong"></div>
				<div class="h-16 rounded-md bg-bg-hover-strong"></div>
			</div>
		{:else if loadError}
			<div class="mt-6 rounded-md border border-error-soft/30 bg-error-bg p-3 text-[12px] text-error-soft break-words">{loadError}</div>
		{:else}
			{#if providers.length === 0}
				<div class="border-b border-border-subtle py-6">
					<p class="text-[13px] text-text-secondary">{m.byok_empty({}, { locale })}</p>
					<p class="mt-0.5 text-[12px] text-text-tertiary">{m.byok_empty_hint({}, { locale })}</p>
				</div>
			{:else}
				<ul class="divide-y divide-border-subtle border-b border-border-subtle">
					{#each providers as provider (provider.name)}
						{@const active = provider.status === "active"}
						<li class="flex items-start gap-3 py-4">
							<div class="min-w-0 flex-1">
								<div class="flex min-w-0 items-center gap-2">
									<span class="truncate font-mono text-[13px] font-medium text-text-primary">{provider.name}</span>
									<span class="tag" data-tone={active ? "success" : "warning"}>
										{active ? m.byok_status_active({}, { locale }) : m.byok_status_needs_reauth({}, { locale })}
									</span>
								</div>
								<p class="mt-0.5 truncate text-[12px] text-text-tertiary">{details(provider)}</p>
								<p class="mt-1 truncate font-mono text-[11px] text-text-placeholder" title={provider.models.map((model) => model.id).join(", ")}>
									{m.byok_models({ count: provider.models.length }, { locale })} · {provider.models.map((model) => model.id).join(", ")}
								</p>
								{#if !active && provider.error}
									<p class="mt-1 line-clamp-2 text-[11px] leading-4 text-error-soft" title={provider.error}>{provider.error}</p>
								{/if}
							</div>
							<div class="flex shrink-0 items-center gap-1">
								{#if !active}
									<button
										type="button"
										class="secondary-key h-10 px-3 text-[12px] sm:h-8"
										disabled={target?.name === provider.name}
										onclick={() => signIn(provider)}
									>{m.byok_sign_in({}, { locale })}</button>
								{/if}
								<button
									type="button"
									class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
									disabled={removing === provider.name}
									aria-label={m.byok_remove({ name: provider.name }, { locale })}
									title={m.byok_remove({ name: provider.name }, { locale })}
									onclick={() => void remove(provider)}
								>
									{#if removing === provider.name}<Spinner class="text-[14px]" />{:else}<Trash2 class="h-4 w-4" />{/if}
								</button>
							</div>
						</li>
					{/each}
				</ul>
			{/if}

			<section class="py-6" aria-live="polite">
				<h2 class="text-[13px] font-medium text-text-primary">{m.byok_connect_heading({}, { locale })}</h2>

				{#if target}
					<div class="mt-3 rounded-md border border-border-subtle bg-bg-surface p-4">
						<p class="font-mono text-[12px] text-text-secondary">{target.name} · {kindLabel(target.kind)}</p>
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
								<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" onclick={() => void byokLogin.cancel()}>{m.common_cancel({}, { locale })}</button>
								<span class="flex items-center gap-2 text-[12px] text-text-tertiary sm:ml-auto"><Spinner class="text-[12px]" />{m.byok_login_waiting({}, { locale })}</span>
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
							</div>
						{/if}
					</div>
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
							<input
								value={name}
								oninput={(event) => (nameDraft = event.currentTarget.value.trim().toLowerCase())}
								maxlength="32"
								autocomplete="off"
								spellcheck="false"
								aria-invalid={!nameValid || nameTaken}
								class="h-10 min-w-0 rounded-[5px] border bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/40 sm:h-8 sm:text-[13px] {nameValid && !nameTaken ? 'border-border-subtle' : 'border-error-soft/50'}"
							/>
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
		{/if}
	</section>
</div>
