<script lang="ts">
import { HttpError } from "@neta-art/cohub";
import { ArrowUpDown, Download, Upload } from "lucide-svelte";
import { onDestroy } from "svelte";
import Dialog from "#lib/components/Dialog.svelte";
import Segmented from "#lib/components/Segmented.svelte";
import Spinner from "#lib/components/Spinner.svelte";
import { saveFile } from "#lib/downloads.svelte.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import FolderBrowser from "./FolderBrowser.svelte";

const {
	machine,
	locale,
	owned = false,
	disabled = false,
}: {
	machine: { id: string; name: string };
	locale: Locale;
	disabled?: boolean;
	/** The owner may allow a folder a transfer was refused in. */
	owned?: boolean;
} = $props();
const id = $props.id();
let open = $state(false);
let mode = $state<"upload" | "download">("upload");
let path = $state("");
let folder = $state("");
let file = $state.raw<File>();
let fileName = $state("");
let picker = $state<HTMLInputElement>();
let pending = $state<AbortController>();
let uploaded = $state("");
let error = $state("");
let refused = $state<string | null>(null);

onDestroy(() => pending?.abort());

function clear() {
	error = "";
	uploaded = "";
	refused = null;
}

async function allow() {
	if (!refused || pending) return;
	try {
		await sdk.machines.allowFolder(machine.name, refused);
	} catch {
		error = m.machines_allow_failed({ name: machine.name }, { locale });
		return;
	}
	await transfer();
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

function pick(next: File) {
	clear();
	file = next;
	fileName = next.name;
}

function destination() {
	const base = folder.trim();
	const separator = base.includes("\\") ? "\\" : "/";
	return (/[\\/]$/.test(base) ? base : base + separator) + fileName.trim();
}

async function transfer() {
	const upload = mode === "upload" ? file : undefined;
	if (pending || (mode === "upload" && !upload)) return;
	clear();
	const target = upload ? destination() : path.trim();
	const controller = new AbortController();
	pending = controller;
	try {
		if (upload) {
			await sdk.machines.upload(machine, target, upload, controller.signal);
			uploaded = target;
			file = undefined;
			fileName = "";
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
			refused = parentFolder(target);
	} finally {
		pending = undefined;
	}
}
</script>

<button type="button" class="secondary-key h-10 px-3 text-[12px] sm:h-8" aria-haspopup="dialog" {disabled} onclick={() => (open = true)}>
	{#if pending && !open}<Spinner class="text-[12px]" />{:else}<ArrowUpDown class="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" />{/if}{m.machines_transfer({}, { locale })}
</button>

<Dialog {open} onClose={() => (open = false)} title={m.machines_transfer({}, { locale })} maxHeight="85vh">
	<form method="post" class="p-4 text-[12px]" onsubmit={(event) => { event.preventDefault(); void transfer(); }}>
		<Segmented
			label={m.machines_transfer({}, { locale })}
			value={mode}
			options={[
				{ value: "upload", label: m.common_upload({}, { locale }), disabled: !!pending },
				{ value: "download", label: m.download({}, { locale }), disabled: !!pending },
			]}
			onchange={(value) => { mode = value; clear(); }}
		/>
		{#if mode === "upload"}
			<input type="file" hidden bind:this={picker} onchange={({ currentTarget }) => {
				const next = currentTarget.files?.[0];
				currentTarget.value = "";
				if (next) pick(next);
			}} />
			<label for="{id}-name" class="mt-4 block text-text-secondary">{m.machines_transfer_name({}, { locale })}</label>
			<div class="mt-1.5 flex gap-2">
				{#if file}
					<input id="{id}-name" type="text" required pattern="[^\/\\]+" bind:value={fileName} disabled={!!pending} oninput={clear} autocomplete="off" spellcheck="false" class="h-10 w-full min-w-0 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px]" />
				{/if}
				<button id={file ? undefined : `${id}-name`} type="button" class="secondary-key h-10 shrink-0 px-3 sm:h-8 {file ? '' : 'w-full'}" disabled={!!pending} onclick={() => picker?.click()}>{m.machines_transfer_choose({}, { locale })}</button>
			</div>
			<label for="{id}-folder" class="mt-4 block text-text-secondary break-all">{m.machines_transfer_folder({ name: machine.name }, { locale })}</label>
			<input id="{id}-folder" type="text" required bind:value={folder} disabled={!!pending} oninput={clear} placeholder="~/Downloads" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" class="mt-1.5 mb-2 h-10 w-full min-w-0 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px]" />
			<FolderBrowser name={machine.name} {locale} {owned} disabled={!!pending} onopen={(next) => { if (next) { folder = next; clear(); } }} />
		{:else}
			<label for="{id}-path" class="mt-4 block text-text-secondary break-all">{m.machines_transfer_path({ name: machine.name }, { locale })}</label>
			<input id="{id}-path" type="text" required bind:value={path} disabled={!!pending} oninput={clear} placeholder="~/Downloads/report.pdf" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" class="mt-1.5 h-10 w-full min-w-0 rounded-[6px] border border-border-subtle bg-bg-input px-2.5 font-mono text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder focus:border-brand/50 disabled:opacity-50 sm:h-8 sm:text-[13px]" />
		{/if}
		{#if error}<p role="alert" class="mt-3 leading-5 text-error-soft">{error}</p>{/if}
		{#if uploaded}<p role="status" class="mt-3 leading-5 text-text-secondary break-all">{m.machines_transfer_uploaded({ path: uploaded }, { locale })}</p>{/if}
		<div class="mt-4 flex flex-wrap items-center justify-end gap-2">
			{#if refused}
				<button type="button" class="secondary-key mr-auto h-10 max-w-full px-3 sm:h-8" disabled={!!pending} onclick={() => void allow()}><span class="truncate">{m.machines_transfer_allow({ folder: refused }, { locale })}</span></button>
			{/if}
			{#if pending}
				<button type="button" class="secondary-key h-10 px-3 sm:h-8" onclick={() => pending?.abort()}>{m.common_cancel({}, { locale })}</button>
			{/if}
			<button type="submit" class="primary-key h-10 px-3 sm:h-8" disabled={!!pending || (mode === "upload" && !file)}>
				{#if pending}<Spinner class="text-[12px]" />{:else if mode === "upload"}<Upload class="h-3.5 w-3.5" aria-hidden="true" />{:else}<Download class="h-3.5 w-3.5" aria-hidden="true" />{/if}{mode === "upload" ? m.common_upload({}, { locale }) : m.download({}, { locale })}
			</button>
		</div>
	</form>
</Dialog>
