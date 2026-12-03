<script lang="ts">
import type {
	ByokProvider,
	ByokProviderKind,
	ByokProvidersChangedEvent,
} from "@neta-art/cohub";
import { ensureAuth } from "#lib/auth.ts";
import * as account from "#lib/features/settings/account-data.ts";
import ConnectProvider from "#lib/features/settings/byok/ConnectProvider.svelte";
import OwnedProvider from "#lib/features/settings/byok/OwnedProvider.svelte";
import SharedProvider from "#lib/features/settings/byok/SharedProvider.svelte";
import { byokLogin } from "#lib/features/settings/byok-login.svelte.ts";
import { onSettingsPageActive } from "#lib/features/settings/page-context.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

const locale = $derived(getLocale());
const providers = $derived(account.byok.data?.providers ?? []);
const shared = $derived(account.byok.data?.shared ?? []);
const kinds = $derived(account.byok.data?.kinds ?? []);
const loadError = $derived(
	account.byok.data
		? ""
		: account.byok.errorMessage(m.byok_load_failed({}, { locale })),
);

function kindLabel(value: ByokProviderKind) {
	return kinds.find((item) => item.kind === value)?.label ?? value;
}

async function refresh(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.byok.load(options);
}

onSettingsPageActive(() => void refresh());

$effect(() => {
	const stopEvents = sdk.onUserEvent((event) => {
		if (event.type !== "byok.providers.changed") return;
		const next = event.payload as ByokProvidersChangedEvent["payload"];
		account.byok.update((data) => ({ ...data, ...next }));
	});
	const stopGap = syncStatus.onGap(() => void refresh({ force: true }));
	return () => {
		stopEvents();
		stopGap();
	};
});

function signIn(provider: ByokProvider) {
	void byokLogin.start(
		{ kind: provider.kind, name: provider.name },
		m.byok_start_failed({}, { locale }),
	);
}
</script>

<div class="flex-1 px-4 py-5 sm:p-6">
	<section class="max-w-2xl">
		<div class="border-b border-border-subtle pb-5">
			<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.page_title_byok({}, { locale })}</h1>
			<p class="mt-1 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.byok_intro({}, { locale })} <a href={locale === "zh-CN" ? "/zh/docs/account/byok" : "/docs/account/byok"} target="_blank" rel="noopener" class="text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.byok_docs_link({}, { locale })}</a></p>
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
						<OwnedProvider
							{provider}
							{locale}
							kindLabel={kindLabel(provider.kind)}
							signingIn={byokLogin.target?.name === provider.name}
							onSignIn={() => signIn(provider)}
						/>
					{/each}
				</ul>
			{/if}

			<ConnectProvider {kinds} {locale} takenNames={providers.map((provider) => provider.name)} />

			{#if shared.length > 0}
				<section class="border-t border-border-subtle pt-6">
					<h2 class="text-[13px] font-medium text-text-primary">{m.byok_shared_heading({}, { locale })}</h2>
					<ul class="divide-y divide-border-subtle">
						{#each shared as provider (provider.name)}
							<SharedProvider {provider} {locale} />
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	</section>
</div>
