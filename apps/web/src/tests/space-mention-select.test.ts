import assert from "node:assert/strict";
import test from "node:test";
import type { SpaceMentionSuggestion } from "#lib/mentions/space.ts";
import { mergeSpaceMentionSuggestions } from "#lib/mentions/space-mention-select.ts";

function suggestion(
	id: string,
	name: string,
	extra: Partial<SpaceMentionSuggestion> = {},
): SpaceMentionSuggestion {
	return {
		type: "space",
		id,
		spaceId: id,
		name,
		description: null,
		ownerProfile: null,
		spaceProfile: { avatarUrl: null },
		href: `/spaces/${id}`,
		uri: `cohub://spaces/${id}`,
		activityAt: null,
		source: "local",
		score: 0,
		textScore: 0,
		recencyScore: 0,
		typePriorityScore: 0,
		...extra,
	};
}

test("empty @ query keeps Recent default order and drops the current space", () => {
	assert.deepEqual(
		mergeSpaceMentionSuggestions({
			local: [
				suggestion("current", "Current"),
				suggestion("gamma", "Gamma"),
				suggestion("alpha", "Alpha Studio"),
			],
			remote: null,
			query: "",
			currentSpaceId: "current",
		})?.map((item) => item.spaceId),
		["gamma", "alpha"],
	);
});

test("official space is pinned only when it matches and is not current", () => {
	const official = suggestion("cohub", "Cohub", { official: true });
	const ids = (query: string, currentSpaceId = "current") =>
		mergeSpaceMentionSuggestions({
			local: [suggestion("cohub-notes", "cohub-notes", { textScore: 0.92 })],
			remote: null,
			fallback: true,
			official,
			query,
			currentSpaceId,
		})?.map((item) => item.spaceId);
	assert.deepEqual(ids(""), ["cohub", "cohub-notes"]);
	assert.deepEqual(ids("cohub"), ["cohub", "cohub-notes"]);
	assert.deepEqual(ids("notes"), ["cohub-notes"]);
	assert.deepEqual(ids("", "cohub"), ["cohub-notes"]);
});
