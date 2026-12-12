<script lang="ts">
const { ratio, size = 12 }: { ratio: number; size?: number } = $props();
const width = $derived(ratio >= 1 ? size : Math.max(size * ratio, size * 0.4));
const height = $derived(ratio >= 1 ? Math.max(size / ratio, size * 0.4) : size);
</script>

<span class="inline-flex shrink-0 items-center justify-center" style:width="{size}px" style:height="{size}px" aria-hidden="true">
	<span class="rounded-[2px] border-[1.5px] border-current" style:width="{width}px" style:height="{height}px"></span>
</span>
