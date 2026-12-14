import { isModelThinkingLevel, type ModelThinkingLevel } from "@cohub/protocol";
import { createSubscriber } from "svelte/reactivity";
import {
	clampThinkingLevel,
	getModelDefaultThinkingLevel,
	getSupportedThinkingLevels,
	type ModelCatalogItem,
} from "#lib/model-catalog.ts";

type ModelPin = {
	provider: string;
	id: string;
	thinkingLevel?: ModelThinkingLevel;
};

const prefix = "cohub:model-pins:v1:";
const unsaved = new Map<string, ModelPin[]>();
let notify: (() => void) | undefined;
const track = createSubscriber((update) => {
	notify = update;
	function onStorage({ key }: StorageEvent) {
		if (key !== null && !key.startsWith(prefix)) return;
		if (key === null) unsaved.clear();
		else unsaved.delete(key);
		update();
	}
	window.addEventListener("storage", onStorage);
	return () => {
		window.removeEventListener("storage", onStorage);
		notify = undefined;
	};
});

export function modelPinsKey(user: string | undefined, harness: string) {
	return user ? `${prefix}${encodeURIComponent(user)}:${harness}` : undefined;
}

function read(key: string): ModelPin[] {
	const pending = unsaved.get(key);
	if (pending) return pending;
	try {
		const pins = JSON.parse(window.localStorage.getItem(key) ?? "[]");
		if (!Array.isArray(pins)) return [];
		return pins.filter(
			(pin) =>
				typeof pin?.provider === "string" &&
				pin.provider &&
				typeof pin.id === "string" &&
				pin.id &&
				(pin.thinkingLevel === undefined ||
					isModelThinkingLevel(pin.thinkingLevel)),
		);
	} catch {
		return [];
	}
}

function effectiveLevel(item: ModelCatalogItem, pin: ModelPin) {
	if (getSupportedThinkingLevels(item).length <= 1) return undefined;
	return clampThinkingLevel(
		item,
		pin.thinkingLevel ?? getModelDefaultThinkingLevel(item),
	);
}

export function modelPinId(item: ModelCatalogItem, level?: ModelThinkingLevel) {
	return JSON.stringify([item.provider, item.id, level]);
}

export function visibleModelPins(key: string, catalog: ModelCatalogItem[]) {
	track();
	const seen = new Set<string>();
	return read(key).flatMap((pin) => {
		const item = catalog.find(
			(model) => model.provider === pin.provider && model.id === pin.id,
		);
		if (!item || item.model.hidden) return [];
		const thinkingLevel = effectiveLevel(item, pin);
		const id = modelPinId(item, thinkingLevel);
		if (seen.has(id)) return [];
		seen.add(id);
		return [{ id, item, thinkingLevel }];
	});
}

export function toggleModelPin(
	key: string,
	item: ModelCatalogItem,
	thinkingLevel?: ModelThinkingLevel,
) {
	const pins = read(key);
	// A narrower catalog can collapse several saved levels into one visible pin.
	const next = pins.filter(
		(pin) =>
			pin.provider !== item.provider ||
			pin.id !== item.id ||
			effectiveLevel(item, pin) !== thinkingLevel,
	);
	if (next.length === pins.length)
		next.push({ provider: item.provider, id: item.id, thinkingLevel });
	try {
		if (next.length) window.localStorage.setItem(key, JSON.stringify(next));
		else window.localStorage.removeItem(key);
		unsaved.delete(key);
	} catch {
		unsaved.set(key, next);
	}
	notify?.();
}
