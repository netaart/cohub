import assert from "node:assert/strict";
import { test } from "node:test";
import {
	modelPinsKey,
	toggleModelPin,
	visibleModelPins,
} from "../lib/stores/model-pins.ts";

test("pins keep their original levels across catalog changes and stay scoped", (t) => {
	const values = new Map<string, string>();
	const original = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: {
			localStorage: {
				getItem: (key: string) => values.get(key) ?? null,
				setItem: (key: string, value: string) => values.set(key, value),
				removeItem: (key: string) => values.delete(key),
			},
		},
	});
	t.after(() => {
		if (original) Object.defineProperty(globalThis, "window", original);
		else Reflect.deleteProperty(globalThis, "window");
	});

	const key = modelPinsKey("alice", "cohub");
	assert.ok(key);
	const item = { provider: "one", id: "a", model: { reasoning: true } };
	const plain = { provider: "two", id: "a", model: {} };
	toggleModelPin(key, item, "high");
	toggleModelPin(key, item, "low");
	toggleModelPin(key, plain);
	const catalog = [plain, item];
	const levels = (models = catalog) =>
		visibleModelPins(key, models).map((p) => p.thinkingLevel);
	assert.deepEqual(levels(), ["high", "low", undefined]);
	assert.equal(modelPinsKey(undefined, "cohub"), undefined);
	for (const other of [
		modelPinsKey("alice", "pi"),
		modelPinsKey("bob", "cohub"),
	]) {
		assert.ok(other);
		assert.deepEqual(visibleModelPins(other, catalog), []);
	}
	const hidden = { ...item, model: { ...item.model, hidden: true } };
	assert.deepEqual(levels([hidden]), ["high", "low"]);
	const limited = {
		...item,
		model: { reasoning: true, thinkingLevelMap: { low: null, medium: null } },
	};
	assert.deepEqual(levels([limited]), ["high"]);
	assert.deepEqual(levels(), ["high", "low", undefined]);
	toggleModelPin(key, limited, "high");
	assert.deepEqual(levels(), [undefined]);
	toggleModelPin(key, plain);
	assert.deepEqual(levels(), []);
});
