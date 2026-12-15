<script lang="ts">
import type { SessionTurnIndexItem } from "@cohub/protocol/model";
import { floatNear } from "#lib/actions/portal.ts";
import TurnNavigatorPanel from "#lib/components/TurnNavigatorPanel.svelte";

type Props = {
	anchor: HTMLElement | null;
	turns: SessionTurnIndexItem[];
	currentSequence?: number | null;
	hasMoreOlder?: boolean;
	hasMoreNewer?: boolean;
	loadingOlder?: boolean;
	loadingNewer?: boolean;
	onClose: () => void;
	onJump: (sequence: number) => void;
	onLoadOlder?: () => void;
	onLoadNewer?: () => void;
};

let {
	anchor,
	turns,
	currentSequence = null,
	hasMoreOlder = false,
	hasMoreNewer = false,
	loadingOlder = false,
	loadingNewer = false,
	onClose,
	onJump,
	onLoadOlder,
	onLoadNewer,
}: Props = $props();

let panel = $state<HTMLDivElement | null>(null);

$effect(() => {
	function outside(event: Event) {
		const target = event.target;
		if (
			target instanceof Node &&
			!panel?.contains(target) &&
			!anchor?.contains(target)
		)
			onClose();
	}
	function keydown(event: KeyboardEvent) {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		onClose();
	}
	const frame = requestAnimationFrame(() =>
		panel
			?.querySelector<HTMLInputElement>('input[type="search"]')
			?.focus({ preventScroll: true }),
	);
	document.addEventListener("pointerdown", outside);
	document.addEventListener("keydown", keydown, true);
	return () => {
		cancelAnimationFrame(frame);
		document.removeEventListener("pointerdown", outside);
		document.removeEventListener("keydown", keydown, true);
	};
});
</script>

<div
	bind:this={panel}
	use:floatNear={{ getAnchor: () => anchor, placement: "bottom-end", gap: 8, zIndex: 130 }}
>
	<TurnNavigatorPanel
		{turns}
		{currentSequence}
		{hasMoreOlder}
		{hasMoreNewer}
		{loadingOlder}
		{loadingNewer}
		onJump={(sequence) => {
			onClose();
			onJump(sequence);
		}}
		{onLoadOlder}
		{onLoadNewer}
	/>
</div>
