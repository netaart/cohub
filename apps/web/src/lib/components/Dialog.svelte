<script lang="ts">
import { X } from "lucide-svelte";
import { untrack } from "svelte";
import { portal } from "#lib/actions/portal.ts";
import { dismissOnBack } from "#lib/back-layers.svelte.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { useNarrowShell } from "#lib/layout/compact-shell.svelte.ts";
import { overlay } from "#lib/motion.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	open,
	onClose,
	title,
	children,
	footer,
	mobile = true,
	maxWidth = "480px",
	maxHeight = "70vh",
	height,
	scrollable = true,
}: {
	open: boolean;
	onClose: () => void;
	title?: string;
	children: import("svelte").Snippet;
	footer?: import("svelte").Snippet;
	mobile?: boolean;
	maxWidth?: string;
	maxHeight?: string;
	height?: string;
	/** Keep the dialog body fixed when the content provides its own layout. */
	scrollable?: boolean;
} = $props();

const locale = $derived(getLocale());
dismissOnBack(
	() => open,
	() => onClose(),
);
const sheet = $derived(mobile && useNarrowShell());

/** Holds the keyboard while open: Escape closes, and focus goes back where it was. */
function holdKeyboard(node: HTMLElement) {
	const returnTo = document.activeElement;
	// Leaving an iframe fires window focus synchronously; its listeners must not become dependencies.
	if (!node.contains(returnTo))
		untrack(() => node.focus({ preventScroll: true }));

	// Focus drops to the body when the focused control is disabled or removed.
	const owns = (focused: Element | null) =>
		focused === document.body || node.contains(focused);
	const onKeydown = (event: KeyboardEvent) => {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		if (isComposingKeyboardEvent(event)) return;
		const top = [...document.querySelectorAll(".modal-portal")].at(-1);
		if (top !== node || !owns(document.activeElement)) return;
		event.preventDefault();
		onClose();
	};
	window.addEventListener("keydown", onKeydown);
	return () => {
		window.removeEventListener("keydown", onKeydown);
		if (!owns(document.activeElement)) return;
		if (returnTo instanceof HTMLElement && returnTo.isConnected)
			returnTo.focus({ preventScroll: true });
	};
}
const clampedMaxHeight = $derived(
	maxHeight === "none"
		? "calc(100dvh - 1.5rem)"
		: `min(${maxHeight}, calc(100dvh - 1.5rem))`,
);
</script>

{#if open}
  <div
    use:portal
    {@attach holdKeyboard}
    class="modal-portal fixed inset-0 z-[var(--z-dialog)] flex justify-center outline-none {sheet ? 'items-end' : 'items-center p-4'}"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
  >
    <div
      class="dialog-backdrop absolute inset-0"
      onclick={onClose}
      aria-hidden="true"
      transition:overlay={{ drawer: sheet }}
    ></div>
    <div
      class="dialog-surface relative w-full"
      class:is-sheet={sheet}
      style:--dialog-max-width={sheet ? "480px" : maxWidth}
      transition:overlay={{ kind: sheet ? "sheet" : "pop" }}
    >
      <div class="flex flex-col" class:h-full={!sheet} style:height style:max-height={clampedMaxHeight}>
        {#if title}
          <div class="h-9 flex items-center justify-between px-3 border-b border-border-subtle text-[10px] font-medium uppercase tracking-wider text-text-tertiary select-none shrink-0">
            <span>{title}</span>
            {@render closeButton()}
          </div>
        {/if}
        <div class="min-h-0 flex-1" class:pb-safe={sheet && !footer} class:overflow-y-auto={scrollable} class:overflow-hidden={!scrollable}>
          {@render children()}
        </div>
        {#if footer}
          <div class="shrink-0" class:pb-safe={sheet}>{@render footer()}</div>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#snippet closeButton()}
  <button
    type="button"
    class="flex h-6 w-6 items-center justify-center rounded-[4px] text-text-tertiary transition-colors duration-100 hover:bg-bg-hover hover:text-text-secondary"
    onclick={onClose}
    title={m.dialog_close({}, { locale })}
    aria-label={m.dialog_close({}, { locale })}
  >
    <X class="h-3.5 w-3.5" />
  </button>
{/snippet}
