import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildFileSnapshot,
	fileCategory,
	fileMetaLine,
	fileStem,
	fileTypeLabel,
	splitFrontmatter,
} from "../../src/board/model/file-preview.js";

const facts = (
	content: string,
	path = "docs/notes.md",
	mimeType = "text/markdown",
) => buildFileSnapshot({ path, content, mimeType });

test("frontmatter in any common fence yields title, cover and excerpt", () => {
	const snapshot = facts(
		"---\ntitle: My Doc\ncover: ./cover.png\n---\n\n# Heading\n\nBody text here.",
	);
	assert.equal(snapshot.title, "My Doc");
	assert.equal(snapshot.coverPath, "docs/cover.png");
	assert.equal(snapshot.excerpt, "Heading\nBody text here.");
	assert.equal(facts("\uFEFF---\ntitle: BOM Doc\n---\nBody").title, "BOM Doc");
	assert.equal(facts("\n\n---\ntitle: X\n---\nBody").title, "X");
	assert.equal(facts("---\ntitle: X\n--- \nBody").title, "X");
	assert.equal(facts("---\ntitle: X\n...\nBody").title, "X");
	assert.equal(facts('+++\ntitle = "Hugo"\n+++\nBody').title, "Hugo");
	assert.equal(facts("---\nname: Agent Skill\n---\nBody").title, "Agent Skill");
	assert.equal(facts("---\nlabel: Labeled\n---\nBody").title, "Labeled");
	assert.equal(facts("---\nheading: Head\n---\nBody").title, "Head");
});

test("without a frontmatter title, an H1 or the filename stem becomes the title", () => {
	const blockScalar = facts("---\ntitle: >\n  Long title\n---\nBody");
	assert.equal(blockScalar.title, "notes");
	assert.equal(blockScalar.excerpt, "Body");
	for (const content of ["# Real Heading\n\nSome body", "Real Heading\n============\n\nSome body"]) {
		const snapshot = facts(content);
		assert.equal(snapshot.title, "Real Heading");
		assert.equal(snapshot.excerpt, "Some body");
	}
	assert.equal(fileStem("docs/notes.md"), "notes");
	assert.equal(fileStem(".npmrc"), ".npmrc");
	assert.equal(
		buildFileSnapshot({ path: "src/a.ts", mimeType: "text/typescript" }).title,
		"a",
	);
});

test("nested image.src is a cover; bare image values that are not paths are ignored", () => {
	assert.equal(facts("---\nimage:\n  src: ./hero.png\n---\nBody").coverPath, "docs/hero.png");
	assert.equal(facts("---\nimage: landscape\n---\nBody").coverPath, undefined);
});

test("json files take name/description/cover and skip raw excerpt", () => {
	const snapshot = buildFileSnapshot({
		path: "package.json",
		mimeType: "application/json",
		content:
			'{\n  "name": "cohub",\n  "description": "A workspace.",\n  "cover": "./icon.png",\n  "version": "1.0.0"\n}',
	});
	assert.equal(snapshot.title, "cohub");
	assert.equal(snapshot.excerpt, "A workspace.");
	assert.equal(snapshot.coverPath, "icon.png");
	assert.equal(fileCategory("package.json", "application/json"), "data");
});

test("code files excerpt the leading comment and keep asterisks", () => {
	const snapshot = buildFileSnapshot({
		path: "src/a.ts",
		mimeType: "text/typescript",
		content: "/** docs for the module */\nexport const a = 1;",
	});
	assert.equal(snapshot.title, "a");
	assert.equal(snapshot.excerpt, "docs for the module");
});

test("unterminated frontmatter stays in the body rather than leaking as excerpt noise", () => {
	const { frontmatter, body } = splitFrontmatter("---\ntitle: X\nno close");
	assert.equal(frontmatter, null);
	assert.match(body, /^---/);
});

test("meta line joins type and size", () => {
	assert.equal(fileTypeLabel("docs/notes.md"), "MD");
	assert.equal(fileTypeLabel("data/rows.json"), "JSON");
	assert.equal(fileTypeLabel("Makefile"), "MAKEFILE");
	assert.equal(fileTypeLabel("https://example.com/"), "LINK");
	assert.equal(fileTypeLabel("https://example.com/docs/guide"), "LINK");
	assert.equal(fileTypeLabel("https://example.com/files/report.pdf"), "PDF");
	assert.equal(fileMetaLine("docs/notes.md", 12_288), "MD · 12 KB");
	assert.equal(fileMetaLine("docs/notes.md", undefined), "MD");
});
