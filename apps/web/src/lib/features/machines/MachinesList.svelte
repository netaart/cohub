<script lang="ts">
import type { Machine, SharedMachine } from "@neta-art/cohub";
import { Plus } from "lucide-svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import {
	machinePlatform,
	machinePresence,
	machineUserLabel,
} from "./format.ts";
import { machineHref, PAIR_MACHINE_HREF } from "./machine-links.ts";
import OsIcon from "./OsIcon.svelte";

const {
	machines,
	shared,
	selectedId,
	loading,
	locale,
	variant,
}: {
	machines: Machine[];
	shared: SharedMachine[];
	selectedId: string | null;
	loading: boolean;
	locale: Locale;
	variant: "sidebar" | "page";
} = $props();

const sidebar = $derived(variant === "sidebar");
const empty = $derived(machines.length === 0 && shared.length === 0);
</script>

{#snippet row(machine: Machine | SharedMachine, caption: string)}
	{@const selected = machine.id === selectedId}
	{@const status = machine.online ? m.machines_online({}, { locale }) : m.machines_offline({}, { locale })}
	<li>
		<a
			href={machineHref(machine.id)}
			aria-current={selected ? "page" : undefined}
			class="flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 transition-colors {selected ? 'bg-bg-active' : 'hover:bg-bg-hover'}"
		>
			<OsIcon os={machine.os} class="h-4 w-4 shrink-0 text-text-tertiary" />
			<span class="min-w-0 flex-1">
				<span class="block truncate text-[13px] text-text-primary {selected ? 'font-medium' : ''}">{machine.name}</span>
				<span class="block truncate text-[11px] text-text-tertiary">{caption}</span>
			</span>
			<span class="h-1.5 w-1.5 shrink-0 rounded-full {machine.online ? 'bg-success' : 'bg-text-placeholder'}" role="img" title={status} aria-label={status}></span>
		</a>
	</li>
{/snippet}

<nav class="flex min-h-0 flex-1 flex-col" aria-label={m.library_machines({}, { locale })}>
	<div class="flex shrink-0 items-center justify-between {sidebar ? 'px-3 pt-2 pb-1' : 'px-4 pt-4 pb-2'}">
		<span class="text-[12px] font-medium text-text-tertiary">{m.library_machines({}, { locale })}</span>
		<a
			href={PAIR_MACHINE_HREF}
			class="flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
			aria-label={m.machines_pair_heading({}, { locale })}
			title={m.machines_pair_heading({}, { locale })}
		>
			<Plus class="h-3.5 w-3.5" />{#if !sidebar}{m.machines_pair_heading({}, { locale })}{/if}
		</a>
	</div>
	<div class="min-h-0 flex-1 overflow-y-auto {sidebar ? 'px-1.5 pb-3' : 'px-2 pb-8'}">
		{#if loading}
			<div class="space-y-1 px-1.5 pt-1" aria-hidden="true">
				<div class="h-11 rounded-[6px] bg-bg-hover-strong"></div>
				<div class="h-11 rounded-[6px] bg-bg-hover-strong"></div>
			</div>
		{:else if empty}
			<p class="px-2 py-3 text-[12px] leading-5 text-text-tertiary">{m.machines_empty({}, { locale })}</p>
		{/if}
		<ul class="flex flex-col gap-px empty:hidden">
			{#each machines as machine (machine.id)}
				{@render row(machine, machinePresence(machine, locale) ?? machine.hostname ?? machinePlatform(machine))}
			{/each}
		</ul>
		{#if shared.length > 0}
			<h3 class="px-2 pt-3 pb-1 text-[11px] text-text-placeholder">{m.machines_shared_heading({}, { locale })}</h3>
			<ul class="flex flex-col gap-px">
				{#each shared as machine (machine.id)}
					{@render row(machine, machineUserLabel(machine.owner))}
				{/each}
			</ul>
		{/if}
	</div>
</nav>
