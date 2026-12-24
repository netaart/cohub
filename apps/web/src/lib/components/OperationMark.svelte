<script lang="ts">
const {
	operation,
	play = true,
}: { operation: "restore" | "delete"; play?: boolean } = $props();
</script>

<span class="operation-mark" data-operation={operation} data-play={play || undefined} aria-hidden="true">
	<span></span>
</span>
