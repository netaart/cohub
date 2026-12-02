import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocsFrontmatter } from "#lib/docs/parse.ts";

test("docs frontmatter keeps the visible description apart from seoDescription", () => {
	const { frontmatter } = parseDocsFrontmatter(
		[
			"---",
			"title: Spaces",
			"description: Create and open Spaces.",
			"seoDescription: How to create and configure a Space, with naming and access.",
			"---",
			"Body",
		].join("\n"),
	);
	assert.equal(frontmatter.description, "Create and open Spaces.");
	assert.equal(
		frontmatter.seoDescription,
		"How to create and configure a Space, with naming and access.",
	);
});

test("docs frontmatter without seoDescription leaves it empty", () => {
	const { frontmatter } = parseDocsFrontmatter(
		"---\ntitle: Chats\ndescription: Use Chats.\n---\nBody",
	);
	assert.equal(frontmatter.description, "Use Chats.");
	assert.equal(frontmatter.seoDescription, "");
});
