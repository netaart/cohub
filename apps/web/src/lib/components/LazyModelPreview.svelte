<script lang="ts" module>
import { createLazyModuleLoader, pending } from "#lib/lazy-module.ts";

const loadModelPreview = createLazyModuleLoader(() =>
	import.meta.env.SSR
		? pending()
		: import("#lib/components/ModelPreview.svelte"),
);
</script>

<script lang="ts">
import type { ModelSource } from "@neta-art/cohub/board/render";
import Spinner from "#lib/components/Spinner.svelte";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { remoteModelSize } from "#lib/model3d/remote-source.ts";
import { m } from "#lib/paraglide/messages.js";

const {
	source,
	url,
	poster,
	autoLoadLimit,
	isMobile = false,
}: {
	source: ModelSource;
	url: string;
	poster?: string;
	autoLoadLimit?: number;
	isMobile?: boolean;
} = $props();

const locale = $derived(getLocale());
let attempt = $state(0);
const ready = $derived.by(() => {
	attempt;
	return Promise.all([loadModelPreview(), remoteModelSize(url)]);
});
</script>

{#await ready}
	<div class="relative flex flex-1 items-center justify-center">
		{#if poster}
			<img src={poster} alt="" class="absolute inset-0 h-full w-full object-contain opacity-85" draggable="false" />
		{/if}
		<Spinner />
	</div>
{:then [{ default: ModelPreview }, size]}
	<ModelPreview source={{ ...source, size }} {poster} {autoLoadLimit} {isMobile} />
{:catch}
	<div class="flex flex-1 flex-col items-center justify-center gap-2 bg-bg-content text-xs text-error-soft">
		{m.model3d_preview_failed({}, { locale })}
		<button type="button" class="action-btn" onclick={() => (attempt += 1)}>{m.common_retry({}, { locale })}</button>
	</div>
{/await}
