<script lang="ts">
import type { Machine } from "@neta-art/cohub";
import {
	Crosshair,
	Maximize,
	Minimize,
	RefreshCw,
	ZoomIn,
	ZoomOut,
} from "lucide-svelte";
import { onDestroy, untrack } from "svelte";
import Spinner from "#lib/components/Spinner.svelte";
import {
	containedRect,
	toDisplayPoint,
} from "#lib/features/space/modules/display-input.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import CopyCommand from "./CopyCommand.svelte";
import { createMachineScreen } from "./machine-screen.svelte.ts";

const { machine, locale }: { machine: Machine; locale: Locale } = $props();
const id = $props.id();
const canFullscreen = document.fullscreenEnabled === true;

const screen = createMachineScreen(() => machine);
onDestroy(() => screen.dispose());

let root = $state<HTMLDivElement>();
let stage = $state<HTMLDivElement>();
let picture = $state<HTMLImageElement>();
let inView = $state(true);
let pageVisible = $state(!document.hidden);
let fullscreen = $state(false);
let zoom = $state(false);
let ratio = $state(16 / 10);
let text = $state("");
/** Nothing to show, only why. */
const blank = $derived(!!screen.failure && !screen.image);
/** Where the next keyboard click lands, 0 to 1 on the machine's screen. */
let aim = { x: 0.5, y: 0.5 };
/** `aim` in pixels on the picture's button. */
let mark = $state({ left: 0, top: 0 });

$effect(() => {
	const visible = inView && pageVisible;
	untrack(() => screen.watch(visible));
});

$effect(() => {
	if (!stage) return;
	const observer = new IntersectionObserver(([entry]) => {
		inView = entry?.isIntersecting ?? true;
	});
	observer.observe(stage);
	return () => observer.disconnect();
});

function content() {
	if (!picture) return null;
	return containedRect(
		picture.getBoundingClientRect(),
		picture.naturalWidth,
		picture.naturalHeight,
	);
}

function place(point: { x: number; y: number }) {
	const rect = content();
	const box = picture?.getBoundingClientRect();
	if (!rect || !box) return;
	aim = point;
	mark = {
		left: rect.left - box.left + point.x * rect.width,
		top: rect.top - box.top + point.y * rect.height,
	};
}

function click(event: MouseEvent) {
	// A click from the keyboard has no position of its own.
	if (event.detail) {
		const rect = content();
		const point = rect && toDisplayPoint(event.clientX, event.clientY, rect);
		if (!point) return;
		place(point);
	}
	void screen.send({ type: "click", ...aim });
}

function move(event: KeyboardEvent) {
	const dx =
		Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
	const dy =
		Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
	if (!dx && !dy) return;
	event.preventDefault();
	const step = event.shiftKey ? 0.05 : 0.005;
	const within = (value: number) => Math.min(1, Math.max(0, value));
	place({ x: within(aim.x + dx * step), y: within(aim.y + dy * step) });
}

async function type(event: SubmitEvent) {
	event.preventDefault();
	const value = text;
	text = "";
	if (!(await screen.send({ type: "text", text: value })) && !text)
		text = value;
}

async function toggleFullscreen() {
	if (fullscreen) await document.exitFullscreen();
	else await root?.requestFullscreen({ navigationUI: "hide" });
}
</script>

<svelte:document
	onvisibilitychange={() => (pageVisible = !document.hidden)}
	onfullscreenchange={() => (fullscreen = document.fullscreenElement === root)}
/>
<svelte:window onpointermove={() => screen.touch()} onkeydown={() => screen.touch()} />

{#snippet tool(label: string, Icon: typeof ZoomIn, onclick: () => void)}
	<button type="button" class="tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px]" aria-label={label} title={label} {onclick}>
		<Icon class="h-4 w-4" aria-hidden="true" />
	</button>
{/snippet}

<div bind:this={root} role="group" aria-label={m.machines_display_open({}, { locale })} class="screen flex flex-col {fullscreen ? 'bg-bg-primary' : ''}">
	<div bind:this={stage} class="stage relative overflow-hidden rounded-[8px] bg-bg-surface {fullscreen ? 'min-h-0 flex-1' : blank ? 'h-48' : ''}" style:aspect-ratio={fullscreen || blank ? undefined : ratio} aria-busy={screen.busy}>
		{#if screen.image}
			<div class="absolute inset-0 {zoom ? 'overflow-auto overscroll-contain' : ''}">
				<button
					type="button"
					class="group relative block cursor-crosshair outline-none {zoom ? 'w-fit' : 'h-full w-full'}"
					aria-label={m.machines_display_hint({ name: machine.name }, { locale })}
					aria-describedby="{id}-keys"
					onfocus={() => place(aim)}
					onclick={click}
					onkeydown={move}
				>
					<img
						bind:this={picture}
						src={screen.image}
						alt=""
						draggable="false"
						class="block select-none {zoom ? 'max-w-none' : 'h-full w-full object-contain'} {screen.fresh ? '' : 'opacity-50'}"
						onload={() => { if (picture?.naturalHeight) ratio = picture.naturalWidth / picture.naturalHeight; }}
					/>
					<span class="pointer-events-none absolute -translate-1/2 text-brand {screen.sending ? '' : 'hidden group-focus-visible:block'}" style:left="{mark.left}px" style:top="{mark.top}px"><Crosshair class="size-5" aria-hidden="true" /></span>
				</button>
			</div>
			<span id="{id}-keys" class="sr-only">{m.machines_display_keys({}, { locale })}</span>
		{/if}
		{#if screen.failure === "off"}
			<div class="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-[13px] leading-5 text-text-secondary">
				<p role="status" class="max-w-sm">{m.machines_display_off({ name: machine.name }, { locale })}</p>
				<div class="w-full max-w-xs text-left"><CopyCommand command="cohub machine display enable" {locale} /></div>
			</div>
		{:else if screen.failure}
			<p role="alert" class="absolute text-[13px] leading-5 {screen.image ? 'inset-x-2 bottom-2 rounded-[6px] bg-bg-elevated px-3 py-2 text-text-primary' : 'inset-0 m-auto h-fit max-w-sm p-4 text-center text-text-secondary'}">{screen.failure === "input" ? m.machines_display_input_failed({}, { locale }) : m.machines_display_failed({ name: machine.name }, { locale })}</p>
		{:else if !screen.fresh}
			<div class="pointer-events-none absolute inset-0 grid place-items-center text-text-secondary"><Spinner class="text-[20px]" /></div>
		{/if}
	</div>
	<div class="flex items-center gap-1 pt-2 {fullscreen ? 'px-2 pb-2' : ''}">
		{#if !blank}
			<form class="flex min-w-0 flex-1 gap-2" method="post" onsubmit={type}>
				<input
					bind:value={text}
					name="text"
					required
					maxlength="4096"
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					enterkeyhint="send"
					aria-label={m.machines_display_text({ name: machine.name }, { locale })}
					placeholder={m.machines_display_text({ name: machine.name }, { locale })}
					class="h-10 min-w-0 flex-1 rounded-[6px] bg-transparent px-2.5 text-[16px] text-text-primary outline-none transition-colors placeholder:text-text-placeholder hover:bg-bg-hover focus:bg-bg-input sm:h-8 sm:text-[13px]"
				/>
				{#if text}<button type="submit" class="secondary-key h-10 shrink-0 px-3 text-[12px] sm:h-8">{m.machines_display_send({}, { locale })}</button>{/if}
			</form>
		{:else}
			<span class="flex-1"></span>
		{/if}
		{#if screen.image}
			{@render tool(zoom ? m.machines_display_fit({}, { locale }) : m.machines_display_zoom({}, { locale }), zoom ? ZoomOut : ZoomIn, () => (zoom = !zoom))}
		{/if}
		{@render tool(m.machines_display_refresh({}, { locale }), RefreshCw, () => screen.refresh())}
		{#if canFullscreen && screen.image}
			{@render tool(fullscreen ? m.display_exit_fullscreen({}, { locale }) : m.display_fullscreen({}, { locale }), fullscreen ? Minimize : Maximize, () => void toggleFullscreen())}
		{/if}
	</div>
</div>

<style>
	/* Leaves the header and the tabs below in view. */
	.screen:not(:fullscreen) .stage {
		max-height: max(12rem, calc(100dvh - 15rem));
	}
</style>
