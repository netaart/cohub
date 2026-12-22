<script lang="ts">
import type { Machine, MachinePairing } from "@neta-art/cohub";
import { untrack } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { formatResetTime } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import CopyCommand from "./CopyCommand.svelte";

const {
	machines,
	locale,
	onPaired,
}: {
	machines: Machine[];
	locale: Locale;
	onPaired: (machine: Machine) => void;
} = $props();

let pairing = $state<MachinePairing | null>(null);
let known = $state<ReadonlySet<string>>(new Set());
let expired = $state(false);
let starting = $state(false);
let error = $state<string | null>(null);

/** The machine that enrolled with the code shown, once the list says so. */
const arrived = $derived(
	pairing ? machines.find((machine) => !known.has(machine.id)) : undefined,
);

$effect(() => {
	const machine = arrived;
	if (machine) untrack(() => onPaired(machine));
});

$effect(() => {
	if (!pairing) return;
	const timer = setTimeout(
		() => (expired = true),
		Math.max(0, Date.parse(pairing.expiresAt) - Date.now()),
	);
	return () => clearTimeout(timer);
});

async function start() {
	starting = true;
	error = null;
	try {
		known = new Set(machines.map((machine) => machine.id));
		pairing = await sdk.machines.createPairing();
		expired = false;
	} catch (caught) {
		error =
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_pair_failed({}, { locale });
	} finally {
		starting = false;
	}
}
</script>

<section aria-live="polite">
	<h1 class="text-[18px] font-semibold tracking-tight text-text-primary">{m.machines_pair_heading({}, { locale })}</h1>
	<p class="mt-1 max-w-xl text-[13px] leading-5 text-text-tertiary">{m.machines_intro({}, { locale })} <a href={locale === "zh-CN" ? "/zh/docs/workspace/machines" : "/docs/workspace/machines"} target="_blank" rel="noopener" class="text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.machines_docs_link({}, { locale })}</a></p>

	{#if pairing && !expired}
		<div class="mt-5 max-w-xl space-y-4 rounded-md border border-border-subtle bg-bg-surface p-3 sm:p-4">
			<div>
				<p class="mb-1.5 text-[12px] text-text-tertiary">{m.machines_pair_install({}, { locale })}</p>
				<CopyCommand command="npm install -g @neta-art/cohub-cli" {locale} />
			</div>
			<div>
				<p class="mb-1.5 text-[12px] text-text-tertiary">{m.machines_pair_run({}, { locale })}</p>
				<CopyCommand command={`cohub machine up --pair ${pairing.code}`} {locale} />
				<p class="mt-1.5 text-[11px] leading-4 text-text-placeholder">{m.machines_pair_expires({ time: formatResetTime(pairing.expiresAt, locale) }, { locale })}</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<span class="flex items-center gap-2 text-[12px] text-text-tertiary"><Spinner class="text-[12px]" />{m.machines_pair_waiting({}, { locale })}</span>
				<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:ml-auto sm:h-8" onclick={() => (pairing = null)}>{m.common_cancel({}, { locale })}</button>
			</div>
		</div>
	{:else}
		{#if pairing && expired}
			<p class="mt-3 text-[12px] text-text-tertiary">{m.machines_pair_expired({}, { locale })}</p>
		{/if}
		<button type="button" class="primary-key mt-5 h-10 px-4 text-[12px] sm:h-8" disabled={starting} onclick={() => void start()}>
			{#if starting}<Spinner class="text-[12px]" />{/if}{pairing && expired ? m.machines_pair_new_code({}, { locale }) : m.machines_pair_start({}, { locale })}
		</button>
		{#if error}<p class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
	{/if}
</section>
