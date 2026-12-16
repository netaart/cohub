import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdown } from "../lib/markdown.ts";

test("renderMarkdown keeps the table source for copying", async () => {
	const table = '| a | b |\n|---|---|\n| $$x$$ $& | `c \\| d` & "e" |';
	const html = await renderMarkdown(`> ${table.replaceAll("\n", "\n> ")}`);
	const source = html.match(/data-markdown-source="([^"]*)"/)?.[1];

	assert.equal(
		source?.replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
		table,
	);
});
