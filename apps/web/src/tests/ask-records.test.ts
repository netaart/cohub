import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskQuestion } from "@neta-art/cohub";
import {
	type AskDraftFields,
	askDraftAnswer,
	askDraftComplete,
	askRecordValue,
	openAskWriting,
} from "#lib/ask-records.ts";

const choice: AskQuestion = {
	type: "choice",
	instructions: "Pick one",
	criteria: { go: "Go", stop: "Stop" },
};

test("ask record reads ignore Object.prototype members", () => {
	const record: Record<string, string> = { toString: "own" };
	assert.equal(askRecordValue(record, "toString"), "own");
	assert.equal(askRecordValue(record, "constructor"), undefined);
	assert.equal(askRecordValue(record, "__proto__"), undefined);
	assert.equal(askRecordValue({}, "toString"), undefined);
	assert.equal(askRecordValue(null, "toString"), undefined);
});

test("a question key named toString starts empty and answers like any other", () => {
	const draft: AskDraftFields = {
		picks: { first: "go" },
		texts: {},
		writing: {},
	};
	assert.equal(askDraftComplete(["first", "toString"], draft), false);
	assert.equal(askDraftAnswer(choice, "toString", draft), null);
	assert.equal(Object.hasOwn(draft.writing, "toString"), false);
	assert.equal(Object.hasOwn(draft.texts, "toString"), false);

	openAskWriting(draft, "toString");
	assert.equal(Object.hasOwn(draft.texts, "toString"), true);
	assert.equal(askRecordValue(draft.texts, "toString"), "");
	assert.equal(askRecordValue(draft.writing, "toString"), true);

	Object.assign(draft.texts, { toString: "use JSON" });
	assert.deepEqual(askDraftAnswer(choice, "toString", draft), {
		type: "text",
		text: "use JSON",
	});
	assert.equal(askDraftComplete(["first", "toString"], draft), true);

	Object.assign(draft.picks, { toString: "go" });
	assert.deepEqual(askDraftAnswer(choice, "toString", draft), {
		type: "choice",
		choice: "go",
		text: "use JSON",
	});
});
