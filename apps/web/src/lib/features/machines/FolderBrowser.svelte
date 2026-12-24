<script lang="ts">
import type { MachineFolders } from "@neta-art/cohub";
import { ChevronRight, Folder } from "lucide-svelte";
import { onMount } from "svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { folderName } from "./format.ts";

const {
	name,
	locale,
	owned,
	disabled = false,
	onopen,
	outdated,
}: {
	name: string;
	locale: Locale;
	/** The owner picks any folder; people the machine is shared with, only allowed ones. */
	owned: boolean;
	disabled?: boolean;
	/** The folder opened, or null back at the starting places. */
	onopen: (path: string | null) => void;
	/** Shown for a sandboxd too old to list folders. */
	outdated?: import("svelte").Snippet;
} = $props();

/** Folders opened from a starting place down; empty while showing those places. */
let trail = $state<string[]>([]);
let listing = $state<MachineFolders | null>(null);
let loading = $state(true);
let error = $state<string | null>(null);
const current = $derived(trail.at(-1) ?? null);

async function open(next: string[]) {
	loading = true;
	error = null;
	try {
		listing = await sdk.machines.folders(name, next.at(-1), { all: owned });
		trail = next;
		onopen(next.at(-1) ?? null);
	} catch (caught) {
		error =
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_folders_failed({}, { locale });
	} finally {
		loading = false;
	}
}

onMount(() => void open([]));
</script>

<div class="overflow-hidden rounded-[6px] border border-border-subtle">
	<nav aria-label={m.machines_folders_trail({}, { locale })} class="folder-trail min-w-0 border-b border-border-subtle bg-bg-surface px-2 py-1.5">
		<ol class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px]">
			<li>
				<button type="button" class="rounded-[4px] px-1 py-1 text-text-secondary underline-offset-2 hover:text-text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50" aria-current={trail.length === 0 ? "location" : undefined} {disabled} onclick={() => void open([])}>{owned ? name : m.machines_folders_allowed({}, { locale })}</button>
			</li>
			{#each trail as path, index (path)}
				<li class="min-w-0">
					<button type="button" class="max-w-full truncate rounded-[4px] px-1 py-1 font-mono underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 {index === trail.length - 1 ? 'font-medium text-text-primary' : 'text-text-secondary hover:text-text-primary'}" title={path} aria-current={index === trail.length - 1 ? "location" : undefined} {disabled} onclick={() => void open(trail.slice(0, index + 1))}>{index === 0 ? path : folderName(path)}</button>
				</li>
			{/each}
		</ol>
	</nav>
	<div class="h-48 overflow-y-auto overscroll-contain p-1" aria-busy={loading}>
		{#if loading && !listing}
			<div class="space-y-1" aria-hidden="true">
				<div class="h-10 rounded-[5px] bg-bg-hover-strong sm:h-8"></div>
				<div class="h-10 rounded-[5px] bg-bg-hover-strong sm:h-8"></div>
			</div>
		{:else if listing && !current && listing.folders.length === 0}
			<div class="p-2 text-[12px] leading-5 text-text-tertiary">
				{#if owned}
					{@render outdated?.()}
				{:else}
					{m.machines_folders_none({}, { locale })}
				{/if}
			</div>
		{:else if listing}
			<ul>
				{#each listing.folders as folder (folder.path)}
					<li>
						<button type="button" class="flex h-10 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-left text-[13px] text-text-primary transition-colors hover:bg-bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand/50 disabled:opacity-60 sm:h-8" disabled={loading || disabled} onclick={() => void open([...trail, folder.path])}>
							<Folder class="h-4 w-4 shrink-0 text-text-tertiary" aria-hidden="true" />
							<span class="min-w-0 flex-1 truncate {current ? '' : 'font-mono text-[12px]'}" title={folder.path}>{folder.name}</span>
							<ChevronRight class="h-4 w-4 shrink-0 text-text-placeholder" aria-hidden="true" />
						</button>
					</li>
				{:else}
					<li class="p-2 text-[12px] text-text-tertiary">{m.machines_folders_empty({}, { locale })}</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>
{#if error}<p role="alert" class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}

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
