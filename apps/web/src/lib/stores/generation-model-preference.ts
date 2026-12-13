import {
	canUseUserScopedCache,
	encodeKeyPart,
	getCacheUserKeyAsync,
} from "#lib/cache/keys.ts";
import { parseGenerationDraftParameters } from "#lib/generation/generation-input.ts";

const STORAGE_PREFIX = "cohub:composer-generation-model:v1";

type GenerationModelPreferenceRecord = {
	id: string;
	updatedAt: number;
};

export type GenerationModelPreference = {
	userKey: string;
	modelId: string | null;
};

function storageKey(userKey: string) {
	return `${STORAGE_PREFIX}:${encodeKeyPart(userKey)}`;
}

function getStorage(userKey: string): Storage | null {
	if (typeof window === "undefined" || !canUseUserScopedCache(userKey))
		return null;
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

export async function readGenerationModelPreference(): Promise<GenerationModelPreference> {
	const userKey = await getCacheUserKeyAsync();
	const storage = getStorage(userKey);
	if (!storage) return { userKey, modelId: null };
	try {
		const parsed = JSON.parse(
			storage.getItem(storageKey(userKey)) ?? "null",
		) as Partial<GenerationModelPreferenceRecord> | null;
		return {
			userKey,
			modelId:
				typeof parsed?.id === "string" && parsed.id.trim()
					? parsed.id.trim()
					: null,
		};
	} catch {
		return { userKey, modelId: null };
	}
}

export async function saveGenerationModelPreference(
	id: string,
	expectedUserKey?: string,
) {
	const normalized = id.trim();
	if (!normalized) return;
	const userKey = await getCacheUserKeyAsync();
	if (expectedUserKey && userKey !== expectedUserKey) return;
	const storage = getStorage(userKey);
	if (!storage) return;
	try {
		storage.setItem(
			storageKey(userKey),
			JSON.stringify({
				id: normalized,
				updatedAt: Date.now(),
			} satisfies GenerationModelPreferenceRecord),
		);
	} catch {
		// Runtime state remains authoritative when storage is unavailable.
	}
}

const PARAMETERS_STORAGE_PREFIX = "cohub:composer-generation-parameters:v1";

export type GenerationParametersByModel = Record<
	string,
	Record<string, unknown>
>;

function parametersStorageKey(userKey: string) {
	return `${PARAMETERS_STORAGE_PREFIX}:${encodeKeyPart(userKey)}`;
}

export async function readGenerationParametersPreference(): Promise<{
	userKey: string;
	parametersByModel: GenerationParametersByModel;
}> {
	const userKey = await getCacheUserKeyAsync();
	const storage = getStorage(userKey);
	if (!storage) return { userKey, parametersByModel: {} };
	try {
		return {
			userKey,
			parametersByModel: parseGenerationDraftParameters(
				JSON.parse(storage.getItem(parametersStorageKey(userKey)) ?? "null"),
			),
		};
	} catch {
		return { userKey, parametersByModel: {} };
	}
}

export function saveGenerationParametersPreference(
	userKey: string,
	parametersByModel: GenerationParametersByModel,
) {
	const storage = getStorage(userKey);
	if (!storage) return;
	try {
		storage.setItem(
			parametersStorageKey(userKey),
			JSON.stringify(parametersByModel),
		);
	} catch {
		// Runtime state remains authoritative when storage is unavailable.
	}
}

const COUNT_STORAGE_PREFIX = "cohub:composer-generation-count:v1";

export type GenerationCountByModel = Record<string, number>;

function countStorageKey(userKey: string) {
	return `${COUNT_STORAGE_PREFIX}:${encodeKeyPart(userKey)}`;
}

function parseGenerationCounts(value: unknown): GenerationCountByModel {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, number] =>
				Number.isSafeInteger(entry[1]) && (entry[1] as number) > 1,
		),
	);
}

export async function readGenerationCountPreference(): Promise<{
	userKey: string;
	countByModel: GenerationCountByModel;
}> {
	const userKey = await getCacheUserKeyAsync();
	const storage = getStorage(userKey);
	if (!storage) return { userKey, countByModel: {} };
	try {
		return {
			userKey,
			countByModel: parseGenerationCounts(
				JSON.parse(storage.getItem(countStorageKey(userKey)) ?? "null"),
			),
		};
	} catch {
		return { userKey, countByModel: {} };
	}
}

export function saveGenerationCountPreference(
	userKey: string,
	countByModel: GenerationCountByModel,
) {
	const storage = getStorage(userKey);
	if (!storage) return;
	try {
		storage.setItem(countStorageKey(userKey), JSON.stringify(countByModel));
	} catch {
		// Runtime state remains authoritative when storage is unavailable.
	}
}
