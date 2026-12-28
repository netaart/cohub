<script lang="ts" module>
/** The shape of each machine's screen, so coming back to one does not move the page. */
const ratios = new Map<string, number>();
</script>

<script lang="ts">
import type { Machine } from "@neta-art/cohub";
import { Maximize, Minimize } from "lucide-svelte";
import { onDestroy } from "svelte";
import DisplayScreen from "#lib/features/space/modules/DisplayScreen.svelte";
import { createDisplayView } from "#lib/features/space/modules/display-view.svelte.ts";
import type { PreviewHeaderAction } from "#lib/features/space/modules/preview-header.ts";
import type { Locale } from "#lib/i18n/locale.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import CopyCommand from "./CopyCommand.svelte";

const { machine, locale }: { machine: Machine; locale: Locale } = $props();

const view = createDisplayView(
	{
		connect: () => sdk.machines.connectDisplay(machine),
	},
	() => true,
);
onDestroy(() => view.dispose());

let box = $state<HTMLDivElement>();
let inView = $state(true);
let expanded = $state(false);
const ratio = $derived(
	view.display?.width && view.display.height
		? view.display.width / view.display.height
		: (ratios.get(machine.id) ?? 16 / 10),
);

$effect(() => {
	if (view.display?.width) ratios.set(machine.id, ratio);
});

$effect(() => {
	if (!expanded || !("wakeLock" in navigator)) return;
	let held: { release: () => Promise<void>; released?: boolean } | null = null;
	let cancelled = false;
	void navigator.wakeLock
		.request("screen")
		.then((lock) => {
			if (cancelled) void lock.release();
			else held = lock;
		})
		.catch(() => undefined);
	return () => {
		cancelled = true;
		if (held && !held.released) void held.release();
	};
});

$effect(() => {
	if (!box) return;
	const observer = new IntersectionObserver(([entry]) => {
		inView = entry?.isIntersecting ?? true;
	});
	observer.observe(box);
	return () => observer.disconnect();
});

/** iPhones have no full screen for a page's elements; there the screen fills the page instead. */
const actions = $derived<PreviewHeaderAction[]>([
	{
		id: "expand",
		label: expanded
			? m.display_exit_fullscreen({}, { locale })
			: m.display_fullscreen({}, { locale }),
		icon: expanded ? Minimize : Maximize,
		active: expanded,
		hidden: document.fullscreenEnabled === true,
		run: () => {
			expanded = !expanded;
		},
	},
]);
</script>

<div
	bind:this={box}
	class={expanded ? "expanded fixed inset-0 z-[110] m-0! bg-bg-surface" : "screen relative overflow-hidden rounded-[8px] border border-border-subtle"}
	style:aspect-ratio={expanded ? undefined : ratio}
>
	<div class={expanded ? "h-full" : "absolute inset-0"}>
		<DisplayScreen {view} label={machine.name} active={inView} canControl {actions}>
			{#snippet explain(problem)}
				{#if problem === "off"}
					<p class="mb-3">{m.machines_display_off({ name: machine.name }, { locale })}</p>
					<div class="text-left"><CopyCommand command="cohub machine display enable" {locale} /></div>
				{:else if problem === "outdated"}
					<p>{m.display_outdated_hint({}, { locale })}</p>
				{:else if problem === "busy"}
					<p>{m.display_busy_hint({}, { locale })}</p>
				{:else}
					<p>{m.machines_display_failed({ name: machine.name }, { locale })}</p>
				{/if}
			{/snippet}
			{#snippet footer({ actions, status })}
				<div class="flex h-10 shrink-0 items-center gap-2 bg-bg-surface pr-1 pl-3">
					{@render status()}
					<div class="ml-auto flex items-center gap-1">
						{#each actions.filter((action) => !action.hidden) as action (action.id)}
							<button
								type="button"
								class="tool-key [--tool-key-size:40px] sm:[--tool-key-size:32px] {action.active ? 'text-brand' : ''}"
								aria-label={action.label}
								aria-pressed={action.active}
								title={action.label}
								onpointerdown={(event) => { if (action.keepFocus) event.preventDefault(); }}
								onclick={(event) => void action.run(event, null)}
							><action.icon class="h-4 w-4" aria-hidden="true" /></button>
						{/each}
					</div>
				</div>
			{/snippet}
		</DisplayScreen>
	</div>
</div>

<style>
	/* The picture keeps the screen's shape, with the toolbar's height below it. */
	.screen {
		box-sizing: content-box;
		min-height: 12rem;
		/* Leaves the header and the tabs below in view. */
		max-height: max(12rem, calc(100dvh - 17rem));
		padding-bottom: 2.5rem;
	}
	.expanded {
		padding: env(safe-area-inset-top) env(safe-area-inset-right)
			env(safe-area-inset-bottom) env(safe-area-inset-left);
	}
</style>
