<script lang="ts">
import type { MachinePort } from "@neta-art/cohub";
import { Check, Copy, ExternalLink, X } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { copyWithFeedback } from "#lib/copy-feedback.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const { name, locale }: { name: string; locale: Locale } = $props();
const id = $props.id();
/** 1 to 65535. */
const PORT_PATTERN =
	"[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5]";
let open = $state(false);
let loading = $state(false);
let failure = $state<"list" | "change" | null>(null);
let links = $state<MachinePort[]>([]);
let draft = $state("");
let form = $state<HTMLFormElement>();
/** The port being allowed or removed. */
let changing = $state<number | null>(null);

$effect(() => {
	if (!open) return;
	const machine = name;
	let active = true;
	loading = true;
	async function load() {
		try {
			const { ports } = await sdk.machines.ports(machine);
			if (!active) return;
			links = ports;
			failure = null;
		} catch {
			if (active) failure = "list";
		} finally {
			if (active) loading = false;
		}
	}
	links = [];
	void load();
	return () => {
		active = false;
	};
});

async function change(value: number, allow: boolean) {
	if (changing !== null) return;
	changing = value;
	failure = null;
	try {
		const { ports } = await (allow
			? sdk.machines.allowPort(name, value)
			: sdk.machines.disallowPort(name, value));
		links = ports;
		// Resetting, unlike clearing, does not leave the empty field marked invalid.
		if (allow) form?.reset();
	} catch {
		failure = "change";
	} finally {
		changing = null;
	}
}
</script>

<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
	{#if loading}<Spinner class="text-[12px]" />{/if}{m.machines_ports({}, { locale })}
</button>
{#if open}
	<div {id} class="order-last mt-1 min-w-0 basis-full space-y-2">
		{#if links.length}
			<ul class="flex flex-wrap gap-1.5">
				{#each links as link (link.port)}
					<li class="flex items-center rounded-[5px] border border-border-subtle">
						<a class="flex h-10 items-center gap-1.5 rounded-l-[5px] pr-2 pl-3 font-mono text-[12px] text-text-primary transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 sm:h-8" href={link.url} target="_blank" rel="noopener noreferrer" title={m.machines_ports_open({ port: String(link.port) }, { locale })}>{link.port}<ExternalLink class="h-3.5 w-3.5 text-text-tertiary" aria-hidden="true" /></a>
						<button
							type="button"
							class="copy-feedback flex h-10 w-10 items-center justify-center text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 sm:h-8 sm:w-8"
							data-copy-label={m.port_copy_url({}, { locale })}
							aria-label={m.port_copy_url({}, { locale })}
							title={m.port_copy_url({}, { locale })}
							onclick={(event) => void copyWithFeedback(event.currentTarget, link.url)}
						>
							<Copy class="h-3.5 w-3.5" aria-hidden="true" />
							<Check class="h-3.5 w-3.5 text-status-running" aria-hidden="true" />
						</button>
						<button
							type="button"
							class="flex h-10 w-10 items-center justify-center rounded-r-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 disabled:opacity-40 sm:h-8 sm:w-8"
							disabled={changing !== null}
							aria-label={m.machines_ports_remove({ port: String(link.port) }, { locale })}
							title={m.machines_ports_remove({ port: String(link.port) }, { locale })}
							onclick={() => void change(link.port, false)}
						>
							{#if changing === link.port}<Spinner class="text-[12px]" />{:else}<X class="h-3.5 w-3.5" aria-hidden="true" />{/if}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
		<form bind:this={form} class="flex items-center gap-2" method="post" onsubmit={(event) => { event.preventDefault(); void change(Number(draft), true); }}>
			<label for="{id}-port" class="shrink-0 text-[12px] text-text-secondary">{m.machines_ports_label({}, { locale })}</label>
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
				class="h-10 w-24 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/40 user-invalid:border-error-soft/50 sm:h-8 sm:text-[13px]"
			/>
			<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={changing !== null}>
				{#if changing !== null && changing === Number(draft)}<Spinner class="text-[12px]" />{/if}{m.machines_ports_add({}, { locale })}
			</button>
		</form>
		{#if failure}
			<p role="alert" class="text-[12px] leading-5 text-error-soft">{failure === "list" ? m.machines_ports_failed({ name }, { locale }) : m.machines_ports_change_failed({ name }, { locale })}</p>
		{/if}
	</div>
{/if}
