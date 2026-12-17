<script lang="ts">
import {
	MACHINE_NAME_PATTERN,
	MACHINE_RUNS_ROOT,
	type Machine,
	type MachineSpace,
} from "@neta-art/cohub";
import { Trash2 } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import { formatTimeAgo } from "#lib/i18n/format.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import CopyCommand from "./CopyCommand.svelte";
import ServeFolder from "./ServeFolder.svelte";

const { machine, locale }: { machine: Machine; locale: Locale } = $props();

let renaming = $state(false);
let picking = $state(false);
let draft = $state("");
let busy = $state<"rename" | "remove" | null>(null);
let error = $state<string | null>(null);

const draftValid = $derived(MACHINE_NAME_PATTERN.test(draft));
const details = $derived(
	[machine.hostname, `${machine.os}/${machine.arch}`]
		.filter(Boolean)
		.join(" · "),
);
const presence = $derived(
	machine.online
		? null
		: machine.lastSeenAt
			? m.machines_last_seen(
					{ time: formatTimeAgo(machine.lastSeenAt, locale) },
					{ locale },
				)
			: m.machines_never_connected({}, { locale }),
);

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

function spaceStatus(space: MachineSpace) {
	if (space.status === "serving")
		return { tone: "success", label: m.machines_space_serving({}, { locale }) };
	if (space.status === "error")
		return { tone: "warning", label: m.machines_space_error({}, { locale }) };
	return { tone: undefined, label: m.machines_space_offline({}, { locale }) };
}

function startRename() {
	draft = machine.name;
	error = null;
	renaming = true;
}

async function rename(event: SubmitEvent) {
	event.preventDefault();
	if (draft === machine.name) {
		renaming = false;
		return;
	}
	if (!draftValid) return;
	busy = "rename";
	error = null;
	try {
		const result = await sdk.machines.rename(machine.name, draft);
		account.machines.update(() => result);
		renaming = false;
	} catch (caught) {
		error = failure(caught, m.machines_rename_failed({}, { locale }));
	} finally {
		busy = null;
	}
}

async function remove() {
	if (!confirm(m.machines_remove_confirm({ name: machine.name }, { locale })))
		return;
	busy = "remove";
	try {
		const result = await sdk.machines.remove(machine.name);
		account.machines.update(() => result);
	} catch (caught) {
		alert(failure(caught, m.machines_remove_failed({}, { locale })));
	} finally {
		busy = null;
	}
}
</script>

<li class="py-4">
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			{#if renaming}
				<form class="flex flex-wrap items-center gap-2" onsubmit={rename}>
					<input
						bind:value={draft}
						aria-label={m.machines_name({}, { locale })}
						aria-invalid={!draftValid}
						maxlength="63"
						autocomplete="off"
						spellcheck="false"
						class="h-10 min-w-0 flex-1 rounded-[5px] border bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors focus:border-brand/40 sm:h-8 sm:max-w-64 sm:text-[13px] {draftValid ? 'border-border-subtle' : 'border-error-soft/50'}"
					/>
					<button type="submit" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={!draftValid || busy === "rename"}>
						{#if busy === "rename"}<Spinner class="text-[12px]" />{/if}{m.common_save({}, { locale })}
					</button>
					<button type="button" class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary sm:h-8" onclick={() => (renaming = false)}>{m.common_cancel({}, { locale })}</button>
				</form>
				<p class="mt-1 text-[11px] leading-4 {draftValid ? 'text-text-placeholder' : 'text-error-soft'}">{m.machines_name_hint({}, { locale })}</p>
			{:else}
				<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
					<span class="truncate font-mono text-[13px] font-medium text-text-primary">{machine.name}</span>
					{#if machine.online}
						<span class="tag" data-tone="success">{m.machines_online({}, { locale })}</span>
					{:else}
						<span class="tag">{m.machines_offline({}, { locale })}</span>
					{/if}
				</div>
			{/if}
			<p class="mt-0.5 truncate text-[12px] text-text-tertiary" title={details}>{details}{presence ? ` · ${presence}` : ""}</p>
			{#if error}<p class="mt-1 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
		</div>
		{#if !renaming}
			<div class="flex shrink-0 items-center gap-1">
				<button
					type="button"
					class="h-10 rounded-[5px] px-2.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 sm:h-8"
					onclick={startRename}
				>{m.common_rename({}, { locale })}</button>
				<button
					type="button"
					class="flex h-10 w-10 items-center justify-center rounded-[5px] text-text-tertiary transition-colors hover:bg-bg-hover hover:text-error-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50 disabled:opacity-50 sm:h-8 sm:w-8"
					aria-label={m.machines_remove({ name: machine.name }, { locale })}
					title={m.machines_remove({ name: machine.name }, { locale })}
					disabled={busy === "remove"}
					onclick={() => void remove()}
				>
					{#if busy === "remove"}<Spinner class="text-[12px]" />{:else}<Trash2 class="h-4 w-4" aria-hidden="true" />{/if}
				</button>
			</div>
		{/if}
	</div>

	{#if machine.spaces.length > 0}
		<ul class="mt-3 space-y-2">
			{#each machine.spaces as space (space.id)}
				{@const status = spaceStatus(space)}
				<li class="flex min-w-0 items-start gap-2">
					<div class="min-w-0 flex-1">
						<a href={`/spaces/${space.id}`} class="block truncate text-[13px] text-text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand/50">{space.name}</a>
						{#if space.root === MACHINE_RUNS_ROOT}
							<p class="truncate text-[11px] text-text-tertiary">{m.machines_space_runs({}, { locale })}</p>
						{:else}
							<p class="truncate font-mono text-[11px] text-text-tertiary" title={space.root}>{space.root}</p>
						{/if}
						{#if space.error}<p class="mt-0.5 line-clamp-2 break-words text-[11px] leading-4 text-error-soft" title={space.error}>{space.error}</p>{/if}
					</div>
					<span class="tag mt-0.5" data-tone={status.tone}>{status.label}</span>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="mt-3 text-[12px] text-text-tertiary">{m.machines_no_spaces({}, { locale })}</p>
		<div class="mt-1.5 max-w-md"><CopyCommand command="cohub machine serve <folder>" {locale} /></div>
	{/if}

	{#if picking && machine.online}
		<ServeFolder {machine} {locale} onclose={() => (picking = false)} />
	{:else if machine.online}
		<button type="button" class="secondary-key mt-3 h-10 px-3 text-[12px] sm:h-8" onclick={() => (picking = true)}>{m.machines_serve_folder({}, { locale })}</button>
	{/if}
</li>
