<script lang="ts">
import type { ComponentProps } from "svelte";
import VideoDeck from "#lib/components/VideoDeck.svelte";
import MediaVideo from "#lib/resource-kit/MediaVideo.svelte";
import { usesMediaDeck } from "#lib/theme.svelte.ts";

let {
	element = $bindable(null),
	nativeOnly = false,
	...props
}: Omit<ComponentProps<typeof MediaVideo>, "controls"> & {
	nativeOnly?: boolean;
} = $props();

const deck = $derived(!nativeOnly && usesMediaDeck());
let native = $state(false);
</script>

<div class={deck ? "video-stage" : "contents"}>
	<MediaVideo {...props} bind:element controls={!deck || !element || native} />
	{#if deck && element}
		<VideoDeck video={element} bind:native />
	{/if}
</div>
