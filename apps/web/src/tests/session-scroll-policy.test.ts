import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSettledSessionPrompt } from "../lib/access/session-capabilities.ts";
import { resolveSessionScrollDefault } from "../lib/features/session-chat/session-scroll-policy.ts";

test("readers open at the loaded head once their prompt access settles", () => {
	const canPrompt = resolveSettledSessionPrompt({
		space: ["session.view", "session.prompt.readonly"],
		session: undefined,
		isAuthenticated: true,
		spaceMember: false,
	});
	assert.equal(canPrompt, null);
	assert.equal(
		resolveSessionScrollDefault({ canPrompt, headLoaded: true }),
		null,
	);
	assert.equal(
		resolveSessionScrollDefault({ canPrompt: false, headLoaded: true }),
		"head",
	);
	assert.equal(
		resolveSessionScrollDefault({ canPrompt: false, headLoaded: false }),
		"tail",
	);
	assert.equal(
		resolveSessionScrollDefault({ canPrompt: true, headLoaded: true }),
		"tail",
	);
});
