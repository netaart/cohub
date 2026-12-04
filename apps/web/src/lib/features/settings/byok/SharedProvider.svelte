<script lang="ts">
import type { ByokSharedProvider } from "@neta-art/cohub";
import { Trash2 } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import UsageLimitsMeter from "#lib/components/UsageLimitsMeter.svelte";
import UserAvatar from "#lib/components/UserAvatar.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { formatResetTime } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { byokUserLabel } from "./format.ts";

const { provider, locale }: { provider: ByokSharedProvider; locale: Locale } =
	$props();

let removing = $state(false);

async function leave() {
	if (!confirm(m.byok_leave_confirm({ name: provider.name }, { locale })))
		return;
	removing = true;
	try {
		const result = await sdk.byok.leave(provider.name);
		account.byok.update(() => result);
	} catch (error) {
		alert(
			error instanceof Error && error.message
				? error.message
				: m.byok_remove_failed({}, { locale }),
		);
	} finally {
		removing = false;
	}
}
</script>

<li class="flex items-start gap-3 py-4">
	<div class="min-w-0 flex-1">
		<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
			<span class="truncate font-mono text-[13px] font-medium text-text-primary">{provider.name}</span>
			{#if provider.status !== "active"}
				<span class="tag" data-tone="warning">{m.byok_status_owner_reauth({}, { locale })}</span>
			{:else if provider.cooldownUntil}
				<span class="tag" data-tone="warning">{m.byok_status_cooldown({ time: formatResetTime(provider.cooldownUntil, locale) }, { locale })}</span>
			{:else}
				<span class="tag" data-tone="success">{m.byok_status_active({}, { locale })}</span>
			{/if}
		</div>
		<p class="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] text-text-tertiary">
			<UserAvatar name={provider.owner.displayName} avatarUrl={provider.owner.avatarUrl} seed={provider.owner.id} size="xxs" />
			<span class="truncate">{m.byok_shared_by({ user: byokUserLabel(provider.owner) }, { locale })}{provider.plan ? ` · ${provider.plan}` : ""}</span>
		</p>
		<p class="mt-1 truncate font-mono text-[11px] text-text-placeholder" title={provider.models.map((model) => model.id).join(", ")}>
			{m.byok_models({ count: provider.models.length }, { locale })} · {provider.models.map((model) => model.id).join(", ")}
		</p>
		{#if provider.status === "active" && provider.limits?.windows.length}
			<div class="mt-2.5 max-w-[360px]"><UsageLimitsMeter limits={[provider.limits]} {locale} /></div>
		{/if}
	</div>
	<button
		type="button"
		class="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-error-bg hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
		disabled={removing}
		aria-label={m.byok_remove({ name: provider.name }, { locale })}
		title={m.byok_remove({ name: provider.name }, { locale })}
		onclick={() => void leave()}
	>
		{#if removing}<Spinner class="text-[14px]" />{:else}<Trash2 class="h-4 w-4" />{/if}
	</button>
</li>
