import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isAppShellPath } from "../lib/app-shell-routes.ts";

const routesDir = fileURLToPath(new URL("../routes", import.meta.url));

function samplePages() {
	return readdirSync(routesDir, { recursive: true, withFileTypes: true })
		.filter(
			(entry) => entry.isFile() && /^\+page\.(svelte|ts)$/.test(entry.name),
		)
		.map((entry) => relative(routesDir, entry.parentPath).split(sep))
		.map((segments) => ({
			app: segments[0] === "(app)",
			path: `/${segments
				.filter((segment) => !/^\(.+\)$/.test(segment))
				.map((segment) =>
					segment.startsWith("[...")
						? "someone/project"
						: segment === "[entity=library]"
							? "apps"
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
