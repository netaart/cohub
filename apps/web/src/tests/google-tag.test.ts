import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGoogleTag } from "../lib/google-tag.ts";

function page(options: { injectedScript?: boolean } = {}) {
	const scripts: { src: string; async: boolean }[] = options.injectedScript
		? [{ src: "/analytics/", async: true }]
		: [];
	const win = {
		addEventListener() {},
		setTimeout,
		document: {
			readyState: "complete",
			querySelector: (selector: string) =>
				selector === 'script[src^="/analytics/"]'
					? (scripts.find((s) => s.src.startsWith("/analytics/")) ?? null)
					: null,
			createElement: () => ({ src: "", async: false }),
			head: {
				append: (script: { src: string; async: boolean }) =>
					scripts.push(script),
			},
		},
	} as unknown as Parameters<typeof loadGoogleTag>[0];
	return { win, scripts };
}

test("loads the Google tag once with a page_view config", () => {
	const { win, scripts } = page();
	loadGoogleTag(win);
	loadGoogleTag(win);
	assert.deepEqual(scripts, [{ src: "/analytics/", async: true }]);
	assert.deepEqual(
		win.dataLayer?.map((entry) => [...(entry as IArguments)][0]),
		["js", "set", "config"],
	);
	assert.deepEqual(win.google_tags_first_party, ["G-FR6ZHM6RKB"]);
});

test("skips the tag Cloudflare already injected", () => {
	const injected = page({ injectedScript: true });
	loadGoogleTag(injected.win);
	assert.equal(injected.scripts.length, 1);
	assert.equal(injected.win.dataLayer, undefined);

	const flagged = page();
	flagged.win.google_tags_first_party = ["G-FR6ZHM6RKB"];
	loadGoogleTag(flagged.win);
	assert.equal(flagged.scripts.length, 0);
});
