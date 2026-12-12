import assert from "node:assert/strict";
import test from "node:test";
import { advanceResultFrame } from "#lib/search/result-frame.ts";

test("a result frame holds while loading and never reorders within a query", () => {
	const idOf = (row: { id: string }) => row.id;
	const rows = (...ids: string[]) => ids.map((id) => ({ id }));
	const first = advanceResultFrame(null, "q", rows("a", "b", "c"), idOf);
	assert.equal(advanceResultFrame(first, "qu", null, idOf), first);
	const next = advanceResultFrame(first, "q", rows("d", "c", "a"), idOf);
	assert.deepEqual(next?.items.map(idOf), ["a", "c", "d"]);
});
