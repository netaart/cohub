<script lang="ts">
import { HttpError, type Machine } from "@neta-art/cohub";
import { Crosshair, Monitor } from "lucide-svelte";
import { onDestroy } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import CopyCommand from "./CopyCommand.svelte";

const { machine, locale }: { machine: Machine; locale: Locale } = $props();
const id = $props.id();
type Input = Parameters<typeof sdk.machines.displayInput>[1];
let open = $state(false);
let pending = $state<AbortController>();
let failure = $state<"off" | "input" | "snapshot">();
let image = $state("");
let zoom = $state(false);
let text = $state("");
let aim = $state({ x: 0.5, y: 0.5 });

function replaceImage(url = "") {
	if (image) URL.revokeObjectURL(image);
	image = url;
}

function close() {
	pending?.abort();
	pending = undefined;
	replaceImage();
	open = zoom = false;
	text = "";
}

onDestroy(close);

async function update(input?: Input) {
	if (pending) return;
	open = true;
	failure = undefined;
	const controller = new AbortController();
	const { signal } = controller;
	pending = controller;
	let sending = !!input;
	try {
		if (input) {
			await sdk.machines.displayInput(machine, input, signal);
			if (signal.aborted) return;
			sending = false;
			if (input.type === "text") text = "";
		}
		const shot = await sdk.machines.displaySnapshot(machine, signal);
		if (!signal.aborted) replaceImage(URL.createObjectURL(shot));
	} catch (error) {
		if (signal.aborted) return;
		replaceImage();
		failure =
			error instanceof HttpError && error.status === 403
				? "off"
				: sending
					? "input"
					: "snapshot";
	} finally {
		if (!signal.aborted) pending = undefined;
	}
}

function click(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
	if (event.detail) {
		const rect = event.currentTarget.getBoundingClientRect();
		aim = {
			x: (event.clientX - rect.left) / rect.width,
			y: (event.clientY - rect.top) / rect.height,
		};
	}
	void update({ type: "click", ...aim });
}

function move(event: KeyboardEvent) {
	const dx =
		Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
	const dy =
		Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
	if (!dx && !dy) return;
	event.preventDefault();
	const step = event.shiftKey ? 0.05 : 0.005;
	aim.x = Math.min(1, Math.max(0, aim.x + dx * step));
	aim.y = Math.min(1, Math.max(0, aim.y + dy * step));
}
</script>

<button type="button" class="secondary-key h-10 gap-1.5 px-3 text-[12px] sm:h-8" aria-expanded={open} aria-controls={id} onclick={() => open ? close() : void update()}>
	<Monitor class="size-3.5" aria-hidden="true" />
	{open ? m.machines_display_close({}, { locale }) : m.machines_display_open({}, { locale })}
</button>
{#if open}
	<div {id} class="order-last mt-1 min-w-0 basis-full space-y-2 text-[12px] text-text-secondary" aria-busy={!!pending}>
		<div class="flex flex-wrap items-center gap-2">
			{#if image}
				<p class="min-w-40 flex-1">{m.machines_display_hint({ name: machine.name }, { locale })}</p>
				<button type="button" class="secondary-key h-10 px-3 sm:h-8" aria-pressed={zoom} onclick={() => (zoom = !zoom)}>{zoom ? m.machines_display_fit({}, { locale }) : m.machines_display_zoom({}, { locale })}</button>
			{/if}
			<button type="button" class="secondary-key h-10 gap-1.5 px-3 sm:h-8" disabled={!!pending} onclick={() => void update()}>
				{#if pending}<Spinner class="text-[12px]" />{/if}{m.machines_display_refresh({}, { locale })}
			</button>
		</div>
		{#if failure === "off"}
			<p role="status">{m.machines_display_off({ name: machine.name }, { locale })}</p>
			<div class="max-w-md"><CopyCommand command="cohub machine display enable" {locale} /></div>
		{:else if failure}
			<p role="alert" class="text-error-soft">{failure === "input" ? m.machines_display_input_failed({}, { locale }) : m.machines_display_failed({ name: machine.name }, { locale })}</p>
		{:else if image}
			<div class="max-h-[55dvh] overflow-auto rounded-[5px]">
				<button type="button" class="group relative block cursor-crosshair focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand disabled:cursor-wait {zoom ? 'w-max min-w-full' : 'w-full'}" aria-label={m.machines_display_hint({ name: machine.name }, { locale })} aria-describedby="{id}-keys" aria-disabled={!!pending} onclick={click} onkeydown={move}>
					<img src={image} alt="" draggable="false" class="block w-full max-w-none select-none" />
					<span class="pointer-events-none absolute hidden -translate-1/2 text-brand group-focus-visible:block" style:left="{aim.x * 100}%" style:top="{aim.y * 100}%"><Crosshair class="size-5" aria-hidden="true" /></span>
				</button>
			</div>
			<span id="{id}-keys" class="sr-only">{m.machines_display_keys({}, { locale })}</span>
			<form class="flex gap-2" method="post" aria-label={m.machines_display_text({ name: machine.name }, { locale })} onsubmit={(event) => { event.preventDefault(); void update({ type: "text", text }); }}>
				<input bind:value={text} name="text" required maxlength="4096" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="send" readonly={!!pending}
					aria-label={m.machines_display_text({ name: machine.name }, { locale })} placeholder={m.machines_display_text({ name: machine.name }, { locale })}
					class="h-10 min-w-0 flex-1 rounded-[5px] border border-border-subtle bg-bg-input px-2.5 text-[16px] text-text-primary placeholder:text-text-placeholder focus:border-brand/50 sm:h-8 sm:text-[13px]" />
				<button type="submit" class="secondary-key h-10 px-3 sm:h-8" disabled={!!pending || !text}>{m.machines_display_send({}, { locale })}</button>
			</form>
		{/if}
	</div>
{/if}
