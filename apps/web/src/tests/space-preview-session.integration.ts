import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

test("idle previews renew the cookie without navigating the iframe", async (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
	let issued = 0;
	const files = {
		createPreviewSession: async () => ({
			token: `session-${++issued}`,
			expiresIn: 600,
		}),
	};
	t.mock.module("../lib/sdk.ts", {
		namedExports: { sdk: { space: () => ({ files }) } },
	});
	const requests: Request[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		requests.push(new Request(url, init));
		return new Response(null, { status: requests.length === 2 ? 503 : 204 });
	});
	Object.assign(globalThis, { $state: <T>(value: T) => value });
	const { createSpacePreviewSessionController } = await import(
		"../lib/space-preview-session.svelte.ts"
	);
	const origin = "https://preview.test";
	let spaceId = "space";
	let path = "a.html";
	const preview = createSpacePreviewSessionController({
		getTarget: () => ({ origin, spaceId, path }),
		errorMessage: () => "Preview failed",
	});
	await preview.reset();
	const initial = `${origin}/s/space/a.html`;
	assert.equal(preview.src, initial);
	for (const delay of [540_000, 1_000, 539_000]) {
		t.mock.timers.tick(delay);
		await setImmediate();
		assert.equal(preview.src, initial);
		assert.equal(preview.error, null);
	}
	assert.deepEqual(
		requests.map((request) => {
			assert.equal(request.url, `${origin}/__session`);
			assert.equal(request.method, "POST");
			assert.equal(request.credentials, "include");
			return request.headers.get("authorization");
		}),
		[
			"Bearer session-1",
			"Bearer session-2",
			"Bearer session-2",
			"Bearer session-3",
		],
	);
	spaceId = "other";
	await preview.reset();
	spaceId = "space";
	path = "b.html";
	await preview.reset();
	assert.equal(preview.src, `${origin}/s/space/b.html`);
	assert.equal(
		requests.at(-1)?.headers.get("authorization"),
		"Bearer session-3",
	);
	preview.stop();
	t.mock.timers.tick(540_000);
	await setImmediate();
	assert.equal(issued, 4);
});
