<script lang="ts">
import { dismissOnBack } from "#lib/back-layers.svelte.ts";
import { useNarrowShell } from "#lib/layout/compact-shell.svelte.ts";
import { overlay } from "#lib/motion.ts";

function portal(node: HTMLElement) {
	if (typeof document === "undefined") return {};
	document.body.appendChild(node);
	return {
		destroy() {
			node.remove();
		},
	};
}

const {
	open,
	onClose,
	maxWidth = "480px",
	mobile = true,
	children,
}: {
	open: boolean;
	onClose: () => void;
	maxWidth?: string;
	mobile?: boolean;
	children: import("svelte").Snippet;
} = $props();

dismissOnBack(
	() => open,
	() => onClose(),
);
const sheet = $derived(mobile && useNarrowShell());

function onKeydown(event: KeyboardEvent) {
	if (event.key === "Escape" && !event.defaultPrevented) {
		event.preventDefault();
		onClose();
	}
}
</script>

{#if open}
	<div
		use:portal
		class="modal-portal fixed inset-0 z-[var(--z-dialog)] flex justify-center {sheet ? 'items-end' : 'items-center p-4'}"
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		onkeydown={onKeydown}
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
			class:flex={!sheet}
			class:flex-col={!sheet}
			style:--dialog-max-width={sheet ? "480px" : maxWidth}
			style:max-height={sheet ? "calc(100dvh - 1rem)" : "min(88dvh, calc(100dvh - 1.5rem))"}
			transition:overlay={{ kind: sheet ? "sheet" : "pop" }}
		>
			{#if sheet}
				<div class="flex justify-center pt-2.5" aria-hidden="true">
					<div class="h-1 w-9 rounded-full bg-border-subtle"></div>
				</div>
			{/if}
			{@render children()}
		</div>
	</div>
{/if}
