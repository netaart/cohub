<script lang="ts">
let {
	children,
	running,
	onsubmit,
	element = $bindable(null),
}: {
	children: import("svelte").Snippet;
	running?: boolean;
	onsubmit?: (event: SubmitEvent) => void;
	element?: HTMLElement | null;
} = $props();

const surfaceClass =
	"composer-surface relative rounded-[var(--chat-composer-radius)] border border-[color:var(--chat-composer-border)] bg-[var(--chat-composer-bg)] p-2 shadow-[0_12px_36px_rgba(15,23,42,0.08)] backdrop-blur-md transition-colors focus-within:border-[color:var(--chat-composer-border-focus)] focus-within:bg-[var(--chat-composer-bg-focus)]";
</script>

{#if onsubmit}
	<form
		bind:this={element}
		class={surfaceClass}
		data-running={running}
		onsubmit={(event) => {
			event.preventDefault();
			onsubmit(event);
		}}
	>
		{#if running !== undefined}<span class="composer-activity" aria-hidden="true"></span>{/if}
		{@render children()}
	</form>
{:else}
	<div bind:this={element} class={surfaceClass} data-running={running}>
		{#if running !== undefined}<span class="composer-activity" aria-hidden="true"></span>{/if}
		{@render children()}
	</div>
{/if}

<style>
	:global(html[data-short-viewport]) .composer-surface {
		padding: 0.25rem 0.375rem;
		border-radius: 18px;
	}
</style>
