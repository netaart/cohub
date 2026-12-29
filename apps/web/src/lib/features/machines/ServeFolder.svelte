<script lang="ts">
import type { MachineSpace } from "@neta-art/cohub";
import { Plus } from "lucide-svelte";
import Dialog from "#lib/components/Dialog.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import * as account from "#lib/features/settings/account-data.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import { buildSpaceLandingRoute } from "#lib/space-routes.ts";
import { cacheSpaceRecordSoon } from "#lib/stores/space-record-cache.ts";
import { goto } from "$app/navigation";
import CopyCommand from "./CopyCommand.svelte";
import FolderBrowser from "./FolderBrowser.svelte";
import { folderName } from "./format.ts";

const {
	machine,
	locale,
	owned = false,
}: {
	/** One of the user's machines, or one shared with them, named `<owner>/<name>`. */
	machine: { name: string; spaces: MachineSpace[] };
	locale: Locale;
	owned?: boolean;
} = $props();
const id = $props.id();

let open = $state(false);
let current = $state<string | null>(null);
let serving = $state(false);
let error = $state<string | null>(null);
/** The Space's name; a folder already served as a Space can be served again under another name. */
let spaceName = $state("");

/** A whole drive is only a place to start from. */
const servable = $derived(
	current !== null && !/^(?:[a-z]:)?[\\/]$/i.test(current),
);
const served = $derived(
	current ? machine.spaces.find((space) => space.root === current) : undefined,
);

function pick(path: string | null) {
	current = path;
	spaceName = path ? folderName(path) : "";
	error = null;
}

function close() {
	if (serving) return;
	open = false;
	pick(null);
}

async function serve(event: SubmitEvent) {
	event.preventDefault();
	if (!current || !servable || served || serving) return;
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
		error =
			caught instanceof Error && caught.message
				? caught.message
				: m.machines_serve_failed({}, { locale });
	} finally {
		serving = false;
	}
}
</script>

<button type="button" class="mt-1 -ml-2 flex h-10 items-center gap-2 rounded-[6px] px-2 text-[13px] text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50" aria-haspopup="dialog" onclick={() => (open = true)}>
	<Plus class="h-3.5 w-3.5" aria-hidden="true" />{m.machines_serve_folder({}, { locale })}
</button>

<Dialog {open} onClose={close} title={m.machines_serve_folder({}, { locale })} maxHeight="85vh">
	<form method="post" class="p-4" onsubmit={serve}>
		<FolderBrowser name={machine.name} {locale} {owned} disabled={serving} onopen={pick}>
			{#snippet outdated()}
				<p>{m.machines_folders_outdated({}, { locale })}</p>
				<div class="mt-1.5"><CopyCommand command="cohub machine serve <folder>" {locale} /></div>
			{/snippet}
		</FolderBrowser>
		<label for="{id}-name" class="mt-4 block text-[12px] text-text-secondary">{m.machines_folders_space_name({}, { locale })}</label>
		<input id="{id}-name" type="text" class="mt-1.5 h-10 w-full min-w-0 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px]" bind:value={spaceName} placeholder={current ? folderName(current) : ""} maxlength="120" autocomplete="off" disabled={serving || !servable || !!served} />
		{#if owned && !served}<p class="mt-2 text-[12px] leading-5 text-text-secondary">{m.runtime_chats_notice({}, { locale })}</p>{/if}
		{#if error}<p role="alert" class="mt-2 text-[12px] leading-5 text-error-soft break-words">{error}</p>{/if}
		<div class="mt-4 flex items-center justify-end gap-2">
			{#if served}
				<a href={`/spaces/${served.id}`} class="mr-auto min-w-0 truncate text-[12px] text-text-secondary underline underline-offset-2 hover:text-text-primary">{m.machines_folders_already({ name: served.name }, { locale })}</a>
			{/if}
			<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" disabled={serving} onclick={close}>{m.common_cancel({}, { locale })}</button>
			<button type="submit" class="primary-key h-10 px-3 text-[12px] sm:h-8" disabled={serving || !servable || !!served}>
				{#if serving}<Spinner class="text-[12px]" />{/if}{m.machines_folders_serve({}, { locale })}
			</button>
		</div>
	</form>
</Dialog>
