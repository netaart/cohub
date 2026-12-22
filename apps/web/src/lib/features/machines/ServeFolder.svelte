<script lang="ts">
import type { MachineFolders, MachineSpace } from "@neta-art/cohub";
import { ChevronRight, Folder } from "lucide-svelte";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { buildSpaceLandingRoute } from "#lib/space-routes.ts";
import { cacheSpaceRecordSoon } from "#lib/stores/space-record-cache.ts";
import { goto } from "$app/navigation";
import CopyCommand from "./CopyCommand.svelte";

const {
	machine,
	locale,
	owned = false,
	onclose,
}: {
	/** One of the user's machines, or one shared with them, named `<owner>/<name>`. */
	machine: { name: string; spaces: MachineSpace[] };
	locale: Locale;
	/** The owner picks any folder; people the machine is shared with, only allowed ones. */
	owned?: boolean;
	onclose: () => void;
} = $props();

/** Folders opened from a starting place down; empty while showing those places. */
let trail = $state<string[]>([]);
let listing = $state<MachineFolders | null>(null);
let loading = $state(true);
let serving = $state(false);
let error = $state<string | null>(null);
/** The Space's name; a folder already served as a Space can be served again under another name. */
let spaceName = $state("");

const current = $derived(trail.at(-1) ?? null);
/** A whole drive is only a place to start from. */
const servable = $derived(
	current !== null && !/^(?:[a-z]:)?[\\/]$/i.test(current),
);
const served = $derived(
	current ? machine.spaces.find((space) => space.root === current) : undefined,
);

const folderName = (path: string) =>
	path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function failure(caught: unknown, fallback: string) {
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

async function open(next: string[]) {
	loading = true;
	error = null;
	try {
		listing = await sdk.machines.folders(machine.name, next.at(-1), {
			all: owned,
		});
		trail = next;
		spaceName = next.at(-1) ? folderName(next.at(-1) as string) : "";
	} catch (caught) {
		error = failure(caught, m.machines_folders_failed({}, { locale }));
	} finally {
		loading = false;
	}
}

async function serve() {
	if (!current) return;
	serving = true;
	error = null;
	try {
		// Creating and binding in one request leaves no empty Space behind if the folder can't be served.
		const { space } = await sdk.spaces.create({
			name: spaceName.trim() || folderName(current),
			source: "web",
			config: { sandbox: { provider: "local" } },
			machine: { name: machine.name, root: current },
		});
		const result = await sdk.machines.list();
		account.machines.update(() => result);
		cacheSpaceRecordSoon(space);
		window.dispatchEvent(new CustomEvent("cohub:space-created"));
		await goto(buildSpaceLandingRoute(space.id));
	} catch (caught) {
		error = failure(caught, m.machines_serve_failed({}, { locale }));
	} finally {
		serving = false;
	}
}

$effect(() => {
	void open([]);
});
</script>

<div class="mt-3 rounded-md border border-border-subtle bg-bg-surface p-3 sm:p-4">
	<nav aria-label={m.machines_folders_trail({}, { locale })} class="folder-trail min-w-0">
		<ol class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px]">
			<li>
				<button type="button" class="rounded-[4px] px-1 py-0.5 text-text-secondary underline-offset-2 hover:text-text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50" aria-current={trail.length === 0 ? "location" : undefined} onclick={() => void open([])}>{owned ? machine.name : m.machines_folders_allowed({}, { locale })}</button>
			</li>
			{#each trail as path, index (path)}
				<li class="min-w-0">
					<button type="button" class="max-w-full truncate rounded-[4px] px-1 py-0.5 font-mono underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 {index === trail.length - 1 ? 'font-medium text-text-primary' : 'text-text-secondary hover:text-text-primary'}" title={path} aria-current={index === trail.length - 1 ? "location" : undefined} onclick={() => void open(trail.slice(0, index + 1))}>{index === 0 ? path : folderName(path)}</button>
				</li>
			{/each}
		</ol>
	</nav>

	{#if loading && !listing}
		<div class="mt-3 space-y-1.5" aria-hidden="true">
			<div class="h-8 rounded-md bg-bg-hover-strong"></div>
			<div class="h-8 rounded-md bg-bg-hover-strong"></div>
		</div>
	{:else if listing && !current && listing.folders.length === 0}
		{#if owned}
			<!-- Only a sandboxd that can't list every folder has none to start from. -->
			<p class="mt-3 text-[12px] leading-5 text-text-tertiary">{m.machines_folders_outdated({}, { locale })}</p>
			<div class="mt-1.5 max-w-md"><CopyCommand command="cohub machine serve <folder>" {locale} /></div>
		{:else}
			<p class="mt-3 text-[12px] leading-5 text-text-tertiary">{m.machines_folders_none({}, { locale })}</p>
		{/if}
	{:else if listing}
		<ul class="mt-2 max-h-72 overflow-y-auto overscroll-contain" aria-busy={loading}>
			{#each listing.folders as folder (folder.path)}
				<li>
					<button type="button" class="flex h-10 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-left text-[13px] text-text-primary transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand/50 disabled:opacity-60 sm:h-8" disabled={loading} onclick={() => void open([...trail, folder.path])}>
						<Folder class="h-4 w-4 shrink-0 text-text-tertiary" aria-hidden="true" />
						<span class="min-w-0 flex-1 truncate {current ? '' : 'font-mono text-[12px]'}" title={folder.path}>{folder.name}</span>
						<ChevronRight class="h-4 w-4 shrink-0 text-text-placeholder" aria-hidden="true" />
					</button>
				</li>
			{:else}
				<li class="px-2 py-2 text-[12px] text-text-tertiary">{m.machines_folders_empty({}, { locale })}</li>
			{/each}
		</ul>
	{/if}

	{#if error}<p class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}

	{#if current && servable && !served}
		<label class="mt-3 flex items-center gap-2 text-[12px] text-text-secondary">
			<span class="shrink-0">{m.machines_folders_space_name({}, { locale })}</span>
			<input type="text" class="h-8 min-w-0 flex-1 rounded-[5px] border border-border-subtle bg-bg-surface px-2 text-[13px] text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50" bind:value={spaceName} placeholder={folderName(current)} maxlength="120" disabled={serving} />
		</label>
	{/if}

	<div class="mt-3 flex flex-wrap items-center gap-2">
		{#if current}
			{#if served}
				<a href={`/spaces/${served.id}`} class="text-[12px] text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.machines_folders_already({ name: served.name }, { locale })}</a>
			{:else if servable}
				<button type="button" class="primary-key h-10 max-w-full px-3 text-[12px] sm:h-8" disabled={serving || loading} onclick={() => void serve()}>
					{#if serving}<Spinner class="text-[12px]" />{/if}<span class="truncate">{m.machines_folders_serve({}, { locale })}</span>
				</button>
			{/if}
		{/if}
		<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:ml-auto sm:h-8" onclick={onclose}>{m.common_cancel({}, { locale })}</button>
	</div>
</div>

<style>
	/* Decorative separators stay out of the accessibility tree. */
	.folder-trail li + li::before {
		content: "/" / "";
		margin-inline-end: 0.25rem;
		color: var(--text-placeholder);
	}
	.folder-trail li {
		display: flex;
		align-items: center;
	}
</style>
