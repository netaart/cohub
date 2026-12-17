<script lang="ts">
import type { MachinesChangedEvent } from "@neta-art/cohub";
import { ensureAuth } from "#lib/auth.ts";
import * as account from "#lib/features/settings/account-data.ts";
import OwnedMachine from "#lib/features/settings/machines/OwnedMachine.svelte";
import PairMachine from "#lib/features/settings/machines/PairMachine.svelte";
import { onSettingsPageActive } from "#lib/features/settings/page-context.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { syncStatus } from "#lib/sync/sync-status.svelte.ts";

const locale = $derived(getLocale());
const machines = $derived(account.machines.data?.machines ?? []);
const shared = $derived(account.machines.data?.shared ?? []);
const loadError = $derived(
	account.machines.data
		? ""
		: account.machines.errorMessage(m.machines_load_failed({}, { locale })),
);

async function refresh(options?: { force?: boolean }) {
	if (await ensureAuth()) await account.machines.load(options);
}

onSettingsPageActive(() => void refresh());

$effect(() => {
	const stopEvents = sdk.onUserEvent((event) => {
		if (event.type !== "machines.changed") return;
		const next = event.payload as MachinesChangedEvent["payload"];
		account.machines.update(() => next);
	});
	const stopGap = syncStatus.onGap(() => void refresh({ force: true }));
	return () => {
		stopEvents();
		stopGap();
	};
});
</script>

<div class="flex-1 px-4 py-5 sm:p-6">
	<section class="max-w-2xl">
		<div class="border-b border-border-subtle pb-5">
			<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.page_title_machines({}, { locale })}</h1>
			<p class="mt-1 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.machines_intro({}, { locale })} <a href={locale === "zh-CN" ? "/zh/docs/workspace/machines" : "/docs/workspace/machines"} target="_blank" rel="noopener" class="text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.machines_docs_link({}, { locale })}</a></p>
		</div>

		{#if account.machines.loading}
			<div class="mt-5 space-y-2" aria-hidden="true">
				<div class="h-16 rounded-md bg-bg-hover-strong"></div>
				<div class="h-16 rounded-md bg-bg-hover-strong"></div>
			</div>
		{:else if loadError}
			<div class="mt-6 rounded-md border border-error-soft/30 bg-error-bg p-3 text-[12px] text-error-soft break-words">{loadError}</div>
		{:else}
			{#if machines.length === 0}
				<div class="border-b border-border-subtle py-6">
					<p class="text-[13px] text-text-secondary">{m.machines_empty({}, { locale })}</p>
					<p class="mt-0.5 text-[12px] text-text-tertiary">{m.machines_empty_hint({}, { locale })}</p>
				</div>
			{:else}
				<ul class="divide-y divide-border-subtle border-b border-border-subtle">
					{#each machines as machine (machine.id)}
						<OwnedMachine {machine} {locale} />
					{/each}
				</ul>
			{/if}

			<PairMachine {machines} {locale} />

			{#if shared.length > 0}
				<section class="border-t border-border-subtle pt-6">
					<h2 class="text-[13px] font-medium text-text-primary">{m.machines_shared_heading({}, { locale })}</h2>
					<ul class="divide-y divide-border-subtle">
						{#each shared as machine (machine.id)}
							<li class="flex min-w-0 items-center gap-2 py-3">
								<div class="min-w-0 flex-1">
									<p class="truncate font-mono text-[13px] text-text-primary">{machine.owner.username ?? machine.owner.displayName}/{machine.name}</p>
									<p class="truncate text-[12px] text-text-tertiary">{m.machines_shared_by({ user: machine.owner.username ? `@${machine.owner.username}` : machine.owner.displayName }, { locale })}</p>
								</div>
								{#if machine.online}
									<span class="tag" data-tone="success">{m.machines_online({}, { locale })}</span>
								{:else}
									<span class="tag">{m.machines_offline({}, { locale })}</span>
								{/if}
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	</section>
</div>
