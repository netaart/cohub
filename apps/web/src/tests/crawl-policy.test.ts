import assert from "node:assert/strict";
import { test } from "node:test";
import { robotsTag } from "../lib/server/robots.ts";
import { params } from "../params.ts";

const isSpaceAddress = (path: string) =>
	"value" in params.spaceAddress["~standard"].validate(path);

test("unknown paths under platform segments are not Space addresses", () => {
	for (const path of ["zh/xxx", "en/xxx", "pricing/x", "docs/a/b", "About/x"])
		assert.equal(isSpaceAddress(path), false, path);
	assert.equal(isSpaceAddress("xxx"), false);
	assert.equal(isSpaceAddress("foo/bar"), true);
	assert.equal(isSpaceAddress("foo/bar/files/a"), true);
});

test("app routes are noindex", () => {
	assert.equal(robotsTag("/(app)/[...address=spaceAddress]"), "noindex");
	assert.equal(robotsTag("/(app)/sessions/new"), "noindex");
	assert.equal(robotsTag("/(public)/pricing"), null);
	assert.equal(robotsTag(null), null);
});
