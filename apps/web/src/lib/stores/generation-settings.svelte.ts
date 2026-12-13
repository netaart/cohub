import { untrack } from "svelte";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import {
	type GenerationCountByModel,
	type GenerationParametersByModel,
	readGenerationCountPreference,
	readGenerationModelPreference,
	readGenerationParametersPreference,
	saveGenerationCountPreference,
	saveGenerationModelPreference,
	saveGenerationParametersPreference,
} from "#lib/stores/generation-model-preference.ts";

const NO_PARAMETERS: Readonly<Record<string, unknown>> = Object.freeze({});

class GenerationSettingsStore {
	modelId = $state<string | null>(null);
	parametersByModel = $state<GenerationParametersByModel>({});
	countByModel = $state<GenerationCountByModel>({});
	#identity: string | null = null;
	#request = 0;

	#sync(identity: string | null) {
		if (identity === this.#identity) return;
		this.#identity = identity;
		const request = ++this.#request;
		this.modelId = null;
		this.parametersByModel = {};
		this.countByModel = {};
		if (!identity) return;
		void Promise.all([
			readGenerationModelPreference(),
			readGenerationParametersPreference(),
			readGenerationCountPreference(),
		])
			.then(([model, parameters, counts]) => {
				if (request !== this.#request || model.userKey !== getCacheUserKey())
					return;
				this.modelId = model.modelId;
				this.parametersByModel = parameters.parametersByModel;
				this.countByModel = counts.countByModel;
			})
			.catch(() => undefined);
	}

	track() {
		$effect(() => {
			const identity = authStore.loaded
				? `${authStore.isAuthenticated}:${authStore.userUuid ?? authStore.claims?.sub ?? "guest"}`
				: null;
			untrack(() => this.#sync(identity));
		});
	}

	parameters(modelId: string | null | undefined) {
		return (modelId && this.parametersByModel[modelId]) || NO_PARAMETERS;
	}

	selectModel(modelId: string) {
		this.modelId = modelId;
		void saveGenerationModelPreference(modelId, getCacheUserKey());
	}

	setParameters(
		modelId: string,
		parameters: Readonly<Record<string, unknown>>,
	) {
		const next = { ...this.parametersByModel };
		const entries = Object.entries(parameters).filter(
			([, value]) => value !== undefined,
		);
		if (entries.length > 0) next[modelId] = Object.fromEntries(entries);
		else delete next[modelId];
		this.parametersByModel = next;
		saveGenerationParametersPreference(getCacheUserKey(), next);
	}

	count(modelId: string | null | undefined) {
		return (modelId && this.countByModel[modelId]) || 1;
	}

	setCount(modelId: string, count: number) {
		const next = { ...this.countByModel };
		if (count > 1) next[modelId] = count;
		else delete next[modelId];
		this.countByModel = next;
		saveGenerationCountPreference(getCacheUserKey(), next);
	}

	setParameter(modelId: string, name: string, value: unknown) {
		this.setParameters(modelId, { ...this.parameters(modelId), [name]: value });
	}
}

export const generationSettings = new GenerationSettingsStore();
