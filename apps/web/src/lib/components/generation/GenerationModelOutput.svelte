<script lang="ts">
import { mediaPreviewCandidates } from "@neta-art/cohub/media";
import { Box, Download } from "lucide-svelte";
import LazyModelPreview from "#lib/components/LazyModelPreview.svelte";
import ModelStillImage from "#lib/components/ModelStillImage.svelte";
import { downloads, saveFile } from "#lib/downloads.svelte.ts";
import type {
	GenerationModelCard,
	ModelFile,
} from "#lib/generation/generation-model-cards.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import {
	MODEL_AUTO_LOAD_BYTES,
	remoteModelSize,
	remoteModelSource,
} from "#lib/model3d/remote-source.ts";
import { m } from "#lib/paraglide/messages.js";
import MediaImage from "#lib/resource-kit/MediaImage.svelte";

const {
	card,
	active,
	chosen = false,
	isMobile = false,
	onActivate,
}: {
	card: GenerationModelCard;
	active: boolean;
	chosen?: boolean;
	isMobile?: boolean;
	onActivate: () => void;
} = $props();

const locale = $derived(getLocale());
const file = $derived(card.file);
const url = $derived(file.url);
const source = $derived(
	card.format && remoteModelSource({ ...file, format: card.format }),
);

let small = $state(false);
$effect(() => {
	small = false;
	if (!active || chosen || isMobile) return;
	let live = true;
	void remoteModelSize(url).then((size) => {
		if (live) small = size !== null && size <= MODEL_AUTO_LOAD_BYTES;
	});
	return () => {
		live = false;
	};
});
const viewing = $derived(active && (chosen || small));
const candidates = $derived(
	mediaPreviewCandidates(
		{ type: "3d", previewUrl: card.poster },
		{ size: 1536 },
	),
);

function download(format: ModelFile) {
	void saveFile({
		key: format.url,
		name: format.name,
		mimeType: format.mimeType,
		source: () => ({ kind: "url", url: format.url }),
	});
}
</script>

<div class="space-y-2">
	<div class="stage" class:compact={!source}>
		{#if source && viewing}
			<LazyModelPreview {source} {url} poster={candidates[0]} {isMobile} autoLoadLimit={chosen ? undefined : MODEL_AUTO_LOAD_BYTES} />
		{:else if source}
			<button type="button" class="cover" onclick={onActivate} aria-label={`${m.model3d_view({}, { locale })} · ${file.name}`}>
				<MediaImage {candidates} alt={file.name} class="cover-media">
					{#snippet fallback()}
						<ModelStillImage {source} cachedOnly={active} alt={file.name} class="cover-media" placeholderClass="flex h-full w-full items-center justify-center text-text-placeholder">
							{#snippet fallback()}
								<Box class="h-8 w-8" strokeWidth={1.25} />
							{/snippet}
						</ModelStillImage>
					{/snippet}
				</MediaImage>
				<span class="secondary-key absolute bottom-3 gap-1.5 px-3 py-1 text-xs"><Box class="h-3.5 w-3.5" />{m.model3d_view({}, { locale })}</span>
			</button>
		{:else}
			<div class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-text-tertiary">
				<Box class="h-8 w-8" strokeWidth={1.25} />
				<p class="max-w-xs text-xs leading-5">{m.model3d_format_unsupported({}, { locale })}</p>
			</div>
		{/if}
	</div>
	<div class="flex flex-wrap gap-1.5">
		{#each card.formats as format (format.url)}
			{@const label = `${m.download({}, { locale })} ${format.label}`}
			<button type="button" class="secondary-key h-7 gap-1 px-2 text-[11px] touch:h-10" disabled={downloads.busy(format.url)} onclick={() => download(format)} title={label} aria-label={label}>
				<Download class="h-3 w-3" />{format.label}
			</button>
		{/each}
	</div>
</div>

<style>
	.stage {
		position: relative;
		display: flex;
		height: min(60vh, 560px);
		min-height: 240px;
		overflow: hidden;
		border-radius: 6px;
		background: var(--bg-primary);
	}

	.cover {
		position: relative;
		display: flex;
		flex: 1;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.cover :global(.cover-media) {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.stage.compact {
		min-height: 120px;
		height: auto;
	}

	.cover:focus-visible {
		outline: 2px solid color-mix(in srgb, var(--brand) 50%, transparent);
		outline-offset: -2px;
	}
</style>
