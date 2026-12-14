<script lang="ts">
import type { ModelSource } from "@neta-art/cohub/board/render";
import type { Snippet } from "svelte";
import { modelStill } from "#lib/model3d/model-still.ts";

const {
	source,
	cachedOnly = false,
	alt = "",
	class: className = "",
	placeholderClass = "",
	fallback,
}: {
	source: ModelSource | null;
	cachedOnly?: boolean;
	alt?: string;
	class?: string;
	placeholderClass?: string;
	fallback?: Snippet;
} = $props();

let probe = $state<HTMLElement>();
let still = $state<string | null>(null);

$effect(() => {
	const current = source;
	const target = probe;
	const onlyCache = cachedOnly;
	still = null;
	if (!current || !target) return;
	let request: AbortController | undefined;
	let url: string | undefined;
	let timer: ReturnType<typeof setTimeout>;
	const observer = new IntersectionObserver(([entry]) => {
		clearTimeout(timer);
		request?.abort();
		if (!entry?.isIntersecting) return;
		timer = setTimeout(
			async () => {
				request = new AbortController();
				const { signal } = request;
				const blob = await modelStill(current, onlyCache, signal);
				if (signal.aborted) return;
				observer.disconnect();
				if (blob) still = url = URL.createObjectURL(blob);
			},
			onlyCache ? 0 : 300,
		);
	});
	observer.observe(target);
	return () => {
		observer.disconnect();
		clearTimeout(timer);
		request?.abort();
		if (url) URL.revokeObjectURL(url);
	};
});
</script>

<span bind:this={probe} class={placeholderClass}>
	{#if still}
		<img src={still} {alt} class={className} decoding="async" draggable="false" />
	{:else}
		{@render fallback?.()}
	{/if}
</span>
