<script lang="ts">
import { HttpError } from "@neta-art/cohub";
import { Download, Upload } from "lucide-svelte";
import { onDestroy } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { saveFile } from "#lib/downloads.svelte.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";

const {
	machine,
	locale,
	owned = false,
}: {
	machine: { id: string; name: string };
	locale: Locale;
	/** The owner may allow a folder a transfer was refused in. */
	owned?: boolean;
} = $props();
const id = $props.id();
let open = $state(false);
let path = $state("");
let picker = $state<HTMLInputElement>();
let input = $state<HTMLInputElement>();
let pending = $state<AbortController>();
let uploaded = $state("");
let error = $state("");
let refused = $state<{ folder: string; file?: File } | null>(null);

onDestroy(() => pending?.abort());

function clear() {
	error = "";
	uploaded = "";
	refused = null;
}

async function allow() {
	if (!refused || pending) return;
	const { folder, file } = refused;
	try {
		await sdk.machines.allowFolder(machine.name, folder);
	} catch {
		error = m.machines_allow_failed({ name: machine.name }, { locale });
		return;
	}
	await transfer(file);
}

/** `~/a.txt` is in `~`, `/a.txt` in `/` and `C:\\a.txt` in `C:\\`. */
const parentFolder = (file: string) =>
	file.replace(/[^\\/]+$/, "").replace(/(?<=[^\\/:])[\\/]$/, "");

function failure(cause: unknown) {
	if (cause instanceof HttpError) {
		if (cause.code === "DESTINATION_EXISTS")
			return m.machines_transfer_exists({}, { locale });
		if (cause.status === 400 || cause.status === 403)
			return m.machines_transfer_denied({}, { locale });
		if (cause.status === 404)
			return m.machines_transfer_missing({}, { locale });
	}
	return m.machines_transfer_failed({}, { locale });
}

async function transfer(file?: File) {
	if (pending) return;
	clear();
	const target = file && /[\\/]$/.test(path) ? path + file.name : path;
	const controller = new AbortController();
	pending = controller;
	try {
		if (file) {
			await sdk.machines.upload(machine, target, file, controller.signal);
			uploaded = target;
		} else {
			const response = await sdk.machines.download(
				machine,
				target,
				controller.signal,
			);
			const blob = await response.blob();
			await saveFile({
				key: `machine:${machine.id}:${target}`,
				name: target.split(/[\\/]/).at(-1) || machine.name,
				source: () => ({ kind: "blob", blob }),
			});
		}
	} catch (cause) {
		if (controller.signal.aborted) return;
		error = failure(cause);
		if (owned && cause instanceof HttpError && cause.status === 403)
			refused = { folder: parentFolder(target), file };
	} finally {
		pending = undefined;
	}
}
</script>

<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
	{#if pending && !open}<Spinner class="text-[12px]" />{/if}{m.machines_transfer({}, { locale })}
</button>
{#if open}
	<form {id} class="order-last mt-1 min-w-0 basis-full text-[12px]" aria-label={m.machines_transfer({}, { locale })} onsubmit={(event) => { event.preventDefault(); void transfer(); }}>
		<label for="{id}-path" class="block font-medium text-text-secondary break-all">{m.machines_transfer_path({ name: machine.name }, { locale })}</label>
		<input
			id="{id}-path" name="path" type="text" required bind:this={input} bind:value={path} disabled={!!pending}
			class="mt-1.5 h-10 w-full min-w-0 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 font-mono text-[16px] text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand/50 sm:h-8 sm:text-[13px]"
			placeholder="~/Downloads/report.pdf" autocorrect="off" autocapitalize="none" spellcheck="false" aria-describedby="{id}-hint" oninput={clear}
		/>
		<p id="{id}-hint" class="mt-1.5 leading-5 text-text-tertiary">{m.machines_transfer_hint({}, { locale })}</p>
		<div class="mt-2 flex flex-wrap items-center gap-2">
			<button type="submit" class="secondary-key h-10 gap-1.5 px-3 sm:h-8" disabled={!!pending}>
				<Download class="h-3.5 w-3.5" aria-hidden="true" />{m.download({}, { locale })}
			</button>
			<input type="file" hidden bind:this={picker} onchange={({ currentTarget }) => {
				const file = currentTarget.files?.[0];
				currentTarget.value = "";
				if (file) void transfer(file);
			}} />
			<button type="button" class="secondary-key h-10 gap-1.5 px-3 sm:h-8" disabled={!!pending} onclick={() => { if (input?.reportValidity()) picker?.click(); }}>
				<Upload class="h-3.5 w-3.5" aria-hidden="true" />{m.common_upload({}, { locale })}
			</button>
			{#if pending}
				<button type="button" class="secondary-key h-10 gap-1.5 px-3 sm:h-8" onclick={() => pending?.abort()}>
					<Spinner class="text-[12px]" />{m.common_cancel({}, { locale })}
				</button>
			{/if}
		</div>
		{#if error}<p role="alert" class="mt-2 leading-5 text-error-soft">{error}</p>{/if}
		{#if refused}
			<button type="button" class="secondary-key mt-2 h-10 max-w-full px-3 sm:h-8" disabled={!!pending} onclick={() => void allow()}><span class="truncate">{m.machines_transfer_allow({ folder: refused.folder }, { locale })}</span></button>
		{/if}
		{#if uploaded}<p role="status" class="mt-2 leading-5 text-text-secondary break-all">{m.machines_transfer_uploaded({ path: uploaded }, { locale })}</p>{/if}
	</form>
{/if}
