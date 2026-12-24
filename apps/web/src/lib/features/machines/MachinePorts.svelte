<script lang="ts">
import type { MachinePort } from "@neta-art/cohub";
import { Check, Copy, ExternalLink, X } from "lucide-svelte";
import { untrack } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { linkEntries, MENU_SEPARATOR } from "#lib/context-menu/menu.ts";
import { copyWithFeedback } from "#lib/copy-feedback.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import MachineRow from "./MachineRow.svelte";
import { machinePorts } from "./machine-ports.ts";

const {
	machine,
	locale,
}: { machine: { id: string; name: string }; locale: Locale } = $props();
const id = $props.id();
/** 1 to 65535. */
const PORT_PATTERN =
	"[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5]";
const name = $derived(machine.name);
const resource = $derived(machinePorts({ id: machine.id, name }));
const links = $derived(resource.data ?? []);
let changeFailed = $state(false);
let draft = $state("");
let form = $state<HTMLFormElement>();
/** The port being allowed or removed. */
let changing = $state<number | null>(null);

$effect(() => {
	const current = resource;
	untrack(() => void current.load());
});

async function change(value: number, allow: boolean) {
	if (changing !== null) return;
	const current = resource;
	changing = value;
	changeFailed = false;
	try {
		const { ports } = await (allow
			? sdk.machines.allowPort(name, value)
			: sdk.machines.disallowPort(name, value));
		if (current.data) current.update(() => ports);
		else await current.load({ force: true });
		// Resetting, unlike clearing, does not leave the empty field marked invalid.
		if (allow) form?.reset();
	} catch {
		changeFailed = true;
	} finally {
		changing = null;
	}
}

function menu(link: MachinePort) {
	return {
		title: `localhost:${link.port}`,
		items: [
			...linkEntries(link.url),
			MENU_SEPARATOR,
			{
				id: "close",
				label: m.machines_ports_remove({ port: String(link.port) }, { locale }),
				icon: X,
				danger: true,
				disabled: changing !== null,
				run: () => void change(link.port, false),
			},
		],
	};
}
</script>

	<form bind:this={form} class="flex items-center gap-2" method="post" onsubmit={(event) => { event.preventDefault(); void change(Number(draft), true); }}>
		<div class="flex h-10 min-w-0 flex-1 items-center rounded-[6px] border border-border-subtle bg-bg-input font-mono text-[16px] transition-colors focus-within:border-brand/50 has-[:user-invalid]:border-error-soft/50 sm:h-8 sm:text-[13px]">
			<label for="{id}-port" class="shrink-0 pl-2.5 text-text-tertiary"><span aria-hidden="true">localhost:</span><span class="sr-only">{m.machines_ports_label({}, { locale })}</span></label>
			<input
				id="{id}-port"
				name="port"
				bind:value={draft}
				required
				inputmode="numeric"
				pattern={PORT_PATTERN}
				title={m.machines_ports_range({}, { locale })}
				placeholder="5173"
				autocomplete="off"
				enterkeyhint="done"
				class="h-full min-w-0 flex-1 bg-transparent pr-2.5 text-text-primary outline-none placeholder:text-text-placeholder"
			/>
		</div>
		<button type="submit" class="secondary-key h-10 shrink-0 px-3 text-[12px] sm:h-8" disabled={changing !== null}>
			{#if changing !== null && changing === Number(draft)}<Spinner class="text-[12px]" />{/if}{m.machines_ports_add({}, { locale })}
		</button>
	</form>
	{#if changeFailed || resource.error}
		<p role="alert" class="mt-2 text-[12px] leading-5 text-error-soft">{changeFailed ? m.machines_ports_change_failed({ name }, { locale }) : m.machines_ports_failed({ name }, { locale })}
			{#if !changeFailed}<button type="button" class="text-text-secondary underline underline-offset-2 hover:text-text-primary disabled:opacity-50" disabled={resource.refreshing} onclick={() => void resource.load({ force: true })}>{m.common_retry({}, { locale })}</button>{/if}
		</p>
	{/if}
	{#if resource.loading}
		<div class="mt-2 h-10 rounded-[6px] bg-bg-hover-strong" aria-hidden="true"></div>
	{:else if links.length > 0}
		<ul class="mt-2">
			{#each links as link (link.port)}
				<li>
					<MachineRow {locale} menu={() => menu(link)} busy={changing === link.port}>
						<a class="group/link flex min-h-11 min-w-0 flex-1 items-center gap-3 text-[13px] outline-none sm:min-h-10" href={link.url} target="_blank" rel="noopener noreferrer" title={m.machines_ports_open({ port: String(link.port) }, { locale })}>
							<span class="w-11 shrink-0 font-mono text-text-primary tabular-nums">{link.port}</span>
							<span class="min-w-0 truncate text-[12px] text-text-tertiary underline-offset-2 group-hover/link:underline group-focus-visible/link:underline">{new URL(link.url).host}</span>
							<ExternalLink class="h-3.5 w-3.5 shrink-0 text-text-tertiary" aria-hidden="true" />
						</a>
						<button
							type="button"
							class="copy-feedback tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px]"
							data-copy-label={m.port_copy_url({}, { locale })}
							aria-label={m.port_copy_url({}, { locale })}
							title={m.port_copy_url({}, { locale })}
							onclick={(event) => void copyWithFeedback(event.currentTarget, link.url)}
						>
							<Copy class="h-3.5 w-3.5" aria-hidden="true" />
							<Check class="h-3.5 w-3.5 text-status-running" aria-hidden="true" />
						</button>
					</MachineRow>
				</li>
			{/each}
		</ul>
	{:else if resource.data}
		<p class="mt-2 text-[12px] leading-5 text-text-tertiary">{m.machines_ports_empty({}, { locale })}</p>
	{/if}
