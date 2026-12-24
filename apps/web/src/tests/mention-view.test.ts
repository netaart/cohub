import assert from "node:assert/strict";
import test from "node:test";
import {
	buildMentionView,
	type MentionSuggestion,
	mentionOrder,
} from "#lib/mentions/mention-view.ts";
import {
	advanceResultFrame,
	type ResultFrame,
} from "#lib/search/result-frame.ts";

const space = (id: string) =>
	({ type: "space", id, spaceId: id, name: id }) as MentionSuggestion;
const connection = (id: string) =>
	({
		type: "connection",
		id: `connection:${id}`,
		name: id,
	}) as MentionSuggestion;
const machine = (id: string) =>
	({ type: "machine", id: `machine:${id}`, name: id }) as MentionSuggestion;
const user = (id: string) =>
	({ type: "user", id: `user:${id}`, name: id }) as MentionSuggestion;

test("rows on screen never move when more results land for the same query", () => {
	const idOf = (item: MentionSuggestion) => `${item.type}:${item.id}`;
	const arrivals = [
		[space("a"), space("b"), connection("k"), machine("s"), user("m")],
		[
			space("c"),
			space("a"),
			space("b"),
			connection("k"),
			machine("s"),
			user("m"),
			user("n"),
		],
	];
	let frame: ResultFrame<MentionSuggestion> | null = null;
	let shown: string[] = [];
	for (const next of arrivals) {
		frame = advanceResultFrame(frame, "q", next, idOf);
		const now: string[] = buildMentionView(
			frame?.items ?? [],
			"all",
			mentionOrder("agent"),
		).items.map((item) => item.id);
		assert.deepEqual(now.slice(0, shown.length), shown);
		shown = now;
	}
	assert.deepEqual(shown, [
		"a",
		"b",
		"connection:k",
		"machine:s",
		"user:m",
		"user:n",
	]);
});
