import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isAppShellPath } from "../lib/app-shell-routes.ts";
import { LIBRARY_ENTITIES } from "../lib/library-routes.ts";

const routesDir = fileURLToPath(new URL("../routes", import.meta.url));

function samplePages() {
	return readdirSync(routesDir, { recursive: true, withFileTypes: true })
		.filter(
			(entry) => entry.isFile() && /^\+page\.(svelte|ts)$/.test(entry.name),
		)
		.map((entry) => relative(routesDir, entry.parentPath).split(sep))
		.flatMap((segments) =>
			segments.includes("[entity=library]")
				? LIBRARY_ENTITIES.filter((entity) => entity !== "spaces").map(
						(entity) =>
							segments.map((segment) =>
								segment === "[entity=library]" ? entity : segment,
							),
					)
				: [segments],
		)
		.map((segments) => ({
			app: segments[0] === "(app)",
			path: `/${segments
				.filter((segment) => !/^\(.+\)$/.test(segment))
				.map((segment) =>
					segment.startsWith("[...")
						? "someone/project"
						: segment.startsWith("[")
							? "x1"
							: segment,
				)
				.join("/")}`,
		}));
}

test("every app route, and no public route, opens from the app shell", () => {
	const pages = samplePages();
	assert.ok(pages.some((page) => page.app));
	for (const { app, path } of pages) {
		assert.equal(isAppShellPath(path), app, path);
		assert.equal(isAppShellPath(`${path}?next=/x/y`), app, `${path}?…`);
	}
	assert.equal(isAppShellPath("/machines/project/w/app"), false);
});
