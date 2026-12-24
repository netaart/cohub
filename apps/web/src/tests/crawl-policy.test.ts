import assert from "node:assert/strict";
import { test } from "node:test";
import {
	robotsTag,
	robotsTxt,
	withDeploymentRobotsTag,
} from "../lib/server/robots.ts";
import { params } from "../params.ts";

const isSpaceAddress = (path: string) =>
	"value" in params.spaceAddress["~standard"].validate(path);

test("unknown paths under platform segments are not Space addresses", () => {
	for (const path of [
		"zh/xxx",
		"en/xxx",
		"pricing/x",
		"gift/x",
		"docs/a/b",
		"About/x",
		"apps/genai-hot",
		"apps/anything",
	])
		assert.equal(isSpaceAddress(path), false, path);
	assert.equal(isSpaceAddress("xxx"), false);
	assert.equal(isSpaceAddress("foo/bar"), true);
	assert.equal(isSpaceAddress("foo/bar/files/a"), true);
});

test("app routes, internal paths and public App pages are noindex", () => {
	const noindex = [
		["/foo/bar", "/(app)/[...address=spaceAddress]"],
		["/sessions", "/(app)/sessions"],
		["/sessions/new", "/(app)/sessions/new"],
		["/spaces/x/sessions/new", "/(app)/spaces/[id]/sessions/new"],
		["/spaces/x/fund", "/(public)/spaces/[id]/fund"],
		["/referrals/abc", "/(public)/referrals/[code]"],
		["/gifts/abc", "/(public)/gifts/[id]"],
		["/trending", "/(public)/trending"],
		["/u/s/w/app", "/(public)/[username]/[spaceSlug]/w/[appSlug]"],
	] as const;
	for (const [path, route] of noindex)
		assert.equal(robotsTag(path, route), "noindex", path);
	assert.equal(robotsTag("/pricing", "/(public)/pricing"), null);
	assert.equal(robotsTag("/gifts", "/(public)/gifts"), null);
	assert.equal(robotsTag("/sessions-fan", null), null);
	assert.equal(robotsTag("/xxx", null), null);
});

test("only production lets crawlers in", () => {
	assert.match(robotsTxt("prod"), /^Disallow: \/spaces\/$/m);
	assert.match(
		robotsTxt("prod"),
		/^Sitemap: https:\/\/cohub\.live\/sitemap\.xml$/m,
	);
	assert.equal(robotsTxt("dev"), "User-agent: *\nDisallow: /\n");

	const asset = () =>
		new Response("x", { headers: { "x-robots-tag": "noindex" } });
	assert.equal(
		withDeploymentRobotsTag(asset(), "dev").headers.get("x-robots-tag"),
		"noindex, nofollow",
	);
	assert.equal(
		withDeploymentRobotsTag(asset(), "prod").headers.get("x-robots-tag"),
		"noindex",
	);
});
