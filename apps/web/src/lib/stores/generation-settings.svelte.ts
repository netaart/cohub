import { untrack } from "svelte";
import { getCacheUserKey } from "#lib/cache/keys.ts";
import { authStore } from "#lib/stores/auth.svelte.ts";
import {
	type GenerationParametersByModel,
	readGenerationModelPreference,
	readGenerationParametersPreference,
	saveGenerationModelPreference,
	saveGenerationParametersPreference,
} from "#lib/stores/generation-model-preference.ts";

const NO_PARAMETERS: Readonly<Record<string, unknown>> = Object.freeze({});

class GenerationSettingsStore {
	modelId = $state<string | null>(null);
	parametersByModel = $state<GenerationParametersByModel>({});
	#identity: string | null = null;
	#request = 0;

	#sync(identity: string | null) {
		if (identity === this.#identity) return;
		this.#identity = identity;
		const request = ++this.#request;
		this.modelId = null;
		this.parametersByModel = {};
		if (!identity) return;
		void Promise.all([
			readGenerationModelPreference(),
			readGenerationParametersPreference(),
		])
			.then(([model, parameters]) => {
				if (request !== this.#request || model.userKey !== getCacheUserKey())
					return;
				this.modelId = model.modelId;
				this.parametersByModel = parameters.parametersByModel;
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

	setParameter(modelId: string, name: string, value: unknown) {
		this.setParameters(modelId, { ...this.parameters(modelId), [name]: value });
	}
}

export const generationSettings = new GenerationSettingsStore();
