<script lang="ts">
import type { PublicGenerationDeclaration } from "@cohub/protocol/generation";
import type { BoardSceneItem } from "@neta-art/cohub/board";
import {
	boardTaskCardSize,
	featuredTaskArtifact,
	getMediaResourceTitle,
	resolveBoardMediaUrl,
	worldPoint,
} from "@neta-art/cohub/board";
import { AudioLines, Image, LoaderCircle, Video, X } from "lucide-svelte";
import { onDestroy, onMount } from "svelte";
import type { BoardAssetSource } from "#lib/board/board-asset-source.ts";
import { referencePortForKind } from "#lib/board/board-content.ts";
import {
	pendingGenerationTaskSnapshot,
	pendingTaskGridPositions,
	pendingTaskPosition,
} from "#lib/board/board-generation.ts";
import type { BoardEditor } from "#lib/board/editor.svelte.ts";
import { canUseUserScopedCache, getCacheUserKey } from "#lib/cache/keys.ts";
import type { ComposerGeneration } from "#lib/components/composer/composer-generation.ts";
import SessionComposer from "#lib/components/SessionComposer.svelte";
import {
	buildGenerationContent,
	type GenerationMediaType,
	type GenerationReference,
	generationAspectRatio,
	generationInputRoles,
	generationInputSpec,
	modelAcceptsGenerationReferences,
	normalizeGenerationReferenceRoles,
	normalizeGenerationReferenceUrl,
	parseGenerationReferences,
	resolveGenerationOperation,
	selectCompatibleGenerationOperation,
	supportsGenerationComposer,
} from "#lib/generation/generation-input.ts";
import { prepareGenerationRequest } from "#lib/generation/generation-request.ts";
import { getGenerationModelPickerItems } from "#lib/generation-model-catalog.ts";
import { getLocale } from "#lib/i18n/locale.svelte.ts";
import { isComposingKeyboardEvent } from "#lib/keyboard.ts";
import { m } from "#lib/paraglide/messages.js";
import { sdk } from "#lib/sdk.ts";
import {
	getCachedGenerationModels,
	loadGenerationModels,
} from "#lib/stores/generation-models-cache.ts";
import { generationSettings } from "#lib/stores/generation-settings.svelte.ts";

const {
	editor,
	spaceId,
	boardId,
	assetSource,
	selectionAddRequest = 0,
	onClose,
}: {
	editor: BoardEditor;
	spaceId: string;
	boardId: string;
	assetSource: BoardAssetSource;
	selectionAddRequest?: number;
	onClose: () => void;
} = $props();

generationSettings.track();

const locale = $derived(getLocale());
const cacheUserKey = getCacheUserKey();
const cacheEnabled = canUseUserScopedCache(cacheUserKey);
const draftKey = $derived(
	`cohub:board-generation:draft:${encodeURIComponent(cacheUserKey)}:${spaceId}:${boardId}`,
);
const initialModels = getCachedGenerationModels();

let prompt = $state("");
let references = $state<GenerationReference[]>([]);
let models = $state.raw<PublicGenerationDeclaration[]>(initialModels);
let loadingModels = $state(initialModels.length === 0);
let modelsError = $state<string | null>(null);
let resolvingSelection = $state(false);
let submitting = $state(false);
let error = $state<string | null>(null);
let wrap = $state<HTMLDivElement | null>(null);
let disposed = false;
let mounted = false;
let lastSelectionAddRequest = 0;

const supportedModels = $derived(
	models.filter((model) => supportsGenerationComposer(model, references)),
);
const model = $derived.by(() => {
	const accepts = (item: PublicGenerationDeclaration) =>
		modelAcceptsGenerationReferences(item, references);
	const preferred = supportedModels.find(
		(item) => item.model === generationSettings.modelId,
	);
	if (preferred && accepts(preferred)) return preferred;
	const pickable = getGenerationModelPickerItems(supportedModels);
	return pickable.find(accepts) ?? preferred ?? pickable[0] ?? null;
});
const parameters = $derived(generationSettings.parameters(model?.model));
const effectiveParameters = $derived.by(() => {
	if (!model) return parameters;
	const operation = selectCompatibleGenerationOperation(
		model,
		references,
		parameters,
	);
	return operation === undefined ? parameters : { ...parameters, operation };
});
const referenceModel = $derived(
	model ? resolveGenerationOperation(model, effectiveParameters) : null,
);
const shownReferences = $derived(
	referenceModel
		? normalizeGenerationReferenceRoles(referenceModel, references)
		: references,
);

function readStorage(key: string) {
	if (!cacheEnabled) return null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeStorage(key: string, value: string | null) {
	if (!cacheEnabled) return;
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {}
}

function mediaIcon(type: GenerationMediaType) {
	if (type === "video") return Video;
	if (type === "audio") return AudioLines;
	return Image;
}

function itemMediaType(item: BoardSceneItem): GenerationMediaType | null {
	if (item.type === "image" || item.type === "video" || item.type === "audio")
		return item.type;
	if (item.type === "file") {
		const mimeType = item.props.snapshot?.mimeType ?? "";
		if (mimeType.startsWith("image/")) return "image";
		if (mimeType.startsWith("video/")) return "video";
		if (mimeType.startsWith("audio/")) return "audio";
	}
	if (item.type === "task") {
		const type = featuredTaskArtifact(item.props.snapshot.artifacts)?.type;
		return type === "image" || type === "video" || type === "audio"
			? type
			: null;
	}
	return null;
}

function itemLabel(item: BoardSceneItem): string {
	if (
		item.type === "image" ||
		item.type === "video" ||
		item.type === "audio" ||
		item.type === "file"
	) {
		return item.props.snapshot?.title ?? getMediaResourceTitle(item.props.src);
	}
	if (item.type === "task") return item.props.snapshot.title;
	return m.board_reference({}, { locale });
}

async function resolveItemReference(
	item: BoardSceneItem,
): Promise<GenerationReference | null> {
	const type = itemMediaType(item);
	if (!type) return null;
	let rawUrl: string | undefined | null;
	if (
		item.type === "image" ||
		item.type === "video" ||
		item.type === "audio" ||
		item.type === "file"
	) {
		rawUrl = await resolveBoardMediaUrl(item.props.src, assetSource);
	} else if (item.type === "task") {
		const artifact = featuredTaskArtifact(item.props.snapshot.artifacts);
		rawUrl = artifact?.type === "text" ? null : artifact?.url;
	}
	const url = rawUrl ? normalizeGenerationReferenceUrl(rawUrl) : null;
	if (!url) return null;
	return { id: item.id, type, url, label: itemLabel(item) };
}

async function addSelectedReferences() {
	const candidates = editor.selectedItems.filter((item) => itemMediaType(item));
	if (candidates.length === 0) return;
	resolvingSelection = true;
	try {
		const results = await Promise.allSettled(
			candidates.map(resolveItemReference),
		);
		if (disposed) return;
		const resolved = results
			.filter(
				(result): result is PromiseFulfilledResult<GenerationReference> =>
					result.status === "fulfilled" && result.value !== null,
			)
			.map((result) => result.value);
		const known = new Set(references.map((reference) => reference.url));
		const added = resolved.filter((reference) => !known.has(reference.url));
		references = [...references, ...added];
		const failed = results.some((result) => result.status === "rejected");
		if (failed || added.length < candidates.length) {
			error = failed
				? m.board_load_media_failed({}, { locale })
				: m.board_some_media_no_url({}, { locale });
		}
	} finally {
		if (!disposed) resolvingSelection = false;
	}
}

function removeReference(id: string) {
	references = references.filter((reference) => reference.id !== id);
}

function updateReferenceRole(id: string, role: string) {
	references = shownReferences.map((reference) =>
		reference.id === id ? { ...reference, role: role || undefined } : reference,
	);
}

function selectModel(modelId: string) {
	generationSettings.selectModel(modelId);
	error = null;
}

function setParameter(name: string, value: unknown) {
	if (model) generationSettings.setParameter(model.model, name, value);
}

function resetParameters() {
	if (!model) return;
	generationSettings.setParameters(model.model, {});
	generationSettings.setCount(model.model, 1);
}

function setCount(count: number) {
	if (model) generationSettings.setCount(model.model, count);
}

const generation: ComposerGeneration = {
	get model() {
		return model;
	},
	get models() {
		return supportedModels;
	},
	get parameters() {
		return effectiveParameters;
	},
	get count() {
		return generationSettings.count(model?.model);
	},
	get media() {
		return referenceModel
			? buildGenerationContent(
					"",
					normalizeGenerationReferenceRoles(referenceModel, references),
				)
			: [];
	},
	get customized() {
		return Object.keys(parameters).length > 0;
	},
	get loading() {
		return loadingModels;
	},
	get loaded() {
		return !loadingModels;
	},
	get error() {
		return modelsError;
	},
	unavailableReason: (item) =>
		modelAcceptsGenerationReferences(item, references)
			? null
			: m.board_incompatible_refs({}, { locale }),
	load: () => {
		if (models.length === 0 && !loadingModels) loadModels();
	},
	select: selectModel,
	setParameter,
	setCount,
	reset: resetParameters,
};

function loadModels() {
	loadingModels = true;
	modelsError = null;
	void loadGenerationModels({ refresh: true })
		.then((loaded) => {
			if (!disposed) models = loaded;
		})
		.catch(() => {
			if (!disposed && models.length === 0)
				modelsError = m.board_models_failed({}, { locale });
		})
		.finally(() => {
			if (!disposed) loadingModels = false;
		});
}

function restoreDraft() {
	try {
		const raw = readStorage(draftKey);
		if (!raw) return;
		const parsed = JSON.parse(raw) as {
			prompt?: unknown;
			references?: unknown;
		};
		if (typeof parsed.prompt === "string") prompt = parsed.prompt;
		references = parseGenerationReferences(parsed.references).filter(
			(reference) => editor.itemById(reference.id) !== null,
		);
	} catch {
		writeStorage(draftKey, null);
	}
}

function persistDraft() {
	writeStorage(
		draftKey,
		prompt.trim() || references.length > 0
			? JSON.stringify({ prompt, references })
			: null,
	);
}

function taskPositions(card: { width: number; height: number }, count: number) {
	const bounds = editor.bounds;
	const first = bounds
		? pendingTaskPosition(bounds, card)
		: editor.viewCenter();
	return pendingTaskGridPositions(first, card, count).map(({ x, y }) =>
		worldPoint(x, y),
	);
}

async function submit() {
	if (submitting) return;
	if (!model) {
		error = loadingModels ? null : m.board_models_failed({}, { locale });
		return;
	}
	const request = prepareGenerationRequest({
		model,
		prompt,
		references,
		parameters,
	});
	if ("error" in request) {
		error = request.error;
		return;
	}
	submitting = true;
	error = null;
	const submittingUserKey = getCacheUserKey();
	const snapshotPrompt = prompt;
	const snapshotReferences = references;
	const sources = request.references.flatMap((reference) => {
		const item = editor.itemById(reference.id);
		if (!item) return [];
		return [
			{
				itemId: item.id,
				kind: reference.type,
				sourcePortId:
					item.type === "task"
						? "artifacts"
						: item.type === "file"
							? "file"
							: reference.type,
				targetPortId: referencePortForKind(reference.type).id,
			},
		];
	});
	const count = generation.count;
	let taskRunIds: string[];
	try {
		const created = await sdk.generations.create({
			spaceId,
			model: request.model.model,
			content: request.content,
			...(Object.keys(request.parameters).length > 0
				? { parameters: request.parameters }
				: {}),
			...(count > 1 ? { count } : {}),
		});
		taskRunIds = created.taskRunIds ?? [created.taskRunId];
	} catch (cause) {
		error =
			cause instanceof Error
				? cause.message
				: m.board_generation_start_failed({}, { locale });
		submitting = false;
		return;
	}

	if (getCacheUserKey() !== submittingUserKey) {
		error = m.board_task_created({}, { locale });
		submitting = false;
		return;
	}

	let nodeAdded = false;
	try {
		const snapshot = pendingGenerationTaskSnapshot({
			prompt: snapshotPrompt,
			model: request.model.model,
		});
		const aspect = generationAspectRatio(request.model, request.parameters);
		const positions = taskPositions(
			boardTaskCardSize(snapshot, aspect),
			taskRunIds.length,
		);
		const ids = taskRunIds.flatMap((taskRunId, index) => {
			const id = editor.addTaskWithSources(
				taskRunId,
				snapshot,
				positions[index] ?? editor.viewCenter(),
				sources,
				{ generation: { boardContext: { version: 1, boardId, sources } } },
				aspect,
			);
			return id ? [id] : [];
		});
		if (ids.length === 0)
			throw new Error(m.board_task_add_failed({}, { locale }));
		nodeAdded = true;
		editor.setSelection(ids);
	} catch {
		error = m.board_generation_started_detail({}, { locale });
	} finally {
		if (prompt === snapshotPrompt) prompt = "";
		if (references === snapshotReferences) references = [];
		persistDraft();
		submitting = false;
	}
	if (nodeAdded) onClose();
}

function handleKeydown(event: KeyboardEvent) {
	if (
		event.key !== "Escape" ||
		event.defaultPrevented ||
		isComposingKeyboardEvent(event)
	)
		return;
	const target = event.target;
	if (target instanceof HTMLTextAreaElement && wrap?.contains(target)) {
		event.preventDefault();
		target.blur();
		return;
	}
	persistDraft();
	onClose();
}

$effect(() => {
	const request = selectionAddRequest;
	if (!mounted || !request || request === lastSelectionAddRequest) return;
	lastSelectionAddRequest = request;
	void addSelectedReferences();
});

$effect(() => {
	prompt;
	references;
	const timer = window.setTimeout(persistDraft, 250);
	return () => window.clearTimeout(timer);
});

onMount(() => {
	restoreDraft();
	void addSelectedReferences();
	mounted = true;
	loadModels();
	requestAnimationFrame(() => wrap?.querySelector("textarea")?.focus());
});

onDestroy(() => {
	disposed = true;
	persistDraft();
});
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="generation-wrap" bind:this={wrap}>
	<SessionComposer
		bind:value={prompt}
		embedded
		mode="generate"
		sending={submitting}
		streamError={error ?? ""}
		placeholder={m.board_describe_generate({}, { locale })}
		currentSpaceId={spaceId}
		headerHasDraft={references.length > 0}
		onsubmit={() => void submit()}
		{header}
		{generation}
	/>
</div>

{#snippet header()}
	{#if shownReferences.length > 0 || resolvingSelection}
		<div class="reference-strip" aria-label={m.board_generation_refs({}, { locale })}>
			{#each shownReferences as reference (reference.id)}
				{@const ReferenceIcon = mediaIcon(reference.type)}
				{@const spec = referenceModel ? generationInputSpec(referenceModel, reference.type) : null}
				{@const roles = generationInputRoles(spec)}
				<div class="reference-pill" title={reference.url}>
					<ReferenceIcon class="h-3.5 w-3.5 shrink-0 text-text-tertiary" />
					<span class="max-w-28 truncate">{reference.label}</span>
					{#if roles.length > 0}
						<select
							class="role-select"
							aria-label={reference.label}
							value={reference.role ?? ""}
							onchange={(event) => updateReferenceRole(reference.id, event.currentTarget.value)}
						>
							{#if !spec?.roleRequired}<option value="">{m.board_auto({}, { locale })}</option>{/if}
							{#each roles as role (role)}<option value={role}>{role.replaceAll("_", " ")}</option>{/each}
						</select>
					{/if}
					<button type="button" class="remove" title={m.board_remove_reference({}, { locale })} aria-label={m.board_remove_reference({}, { locale })} onclick={() => removeReference(reference.id)}>
						<X class="h-3 w-3" />
					</button>
				</div>
			{/each}
			{#if resolvingSelection}<LoaderCircle class="h-3.5 w-3.5 shrink-0 animate-spin text-text-tertiary" />{/if}
		</div>
	{/if}
{/snippet}

<style>
	.generation-wrap {
		position: absolute;
		left: 50%;
		bottom: 64px;
		z-index: 28;
		width: min(560px, calc(100% - 24px));
		transform: translateX(-50%);
	}
	.reference-strip {
		display: flex;
		align-items: center;
		gap: 6px;
		overflow-x: auto;
		padding: 2px 4px 8px;
		scrollbar-width: none;
	}
	.reference-strip::-webkit-scrollbar {
		display: none;
	}
	.reference-pill {
		display: flex;
		min-width: 0;
		flex: 0 0 auto;
		align-items: center;
		gap: 6px;
		height: 30px;
		border: 1px solid var(--border-subtle);
		border-radius: 10px;
		background: var(--bg-surface);
		padding: 0 4px 0 9px;
		font-size: 11.5px;
		color: var(--text-secondary);
	}
	.role-select {
		max-width: 96px;
		border: 0;
		background: transparent;
		font-size: 11px;
		color: var(--text-tertiary);
		outline: none;
	}
	.remove {
		display: flex;
		width: 22px;
		height: 22px;
		align-items: center;
		justify-content: center;
		border-radius: 6px;
		color: var(--text-placeholder);
		transition:
			color 150ms,
			background-color 150ms;
	}
	.remove:hover {
		background: var(--bg-hover);
		color: var(--text-primary);
	}
	@media (pointer: coarse) {
		.generation-wrap {
			bottom: calc(64px + env(safe-area-inset-bottom, 0px));
		}
		.remove {
			width: 28px;
			height: 28px;
		}
	}
	@media (max-width: 520px) {
		.generation-wrap {
			width: calc(100% - 16px);
		}
	}
</style>
