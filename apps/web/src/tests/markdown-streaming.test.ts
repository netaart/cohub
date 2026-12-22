import assert from "node:assert/strict";
import { test } from "node:test";
import {
	renderMarkdown,
	renderMarkdownBlocks,
	renderStreamingMarkdownSplit,
	type StreamingMarkdownRender,
	splitStreamingStableMarkdown,
} from "../lib/markdown.ts";

async function renderSplit(source: string) {
	const { stableBlocks, tailHtml } = await renderStreamingMarkdownSplit(source);
	return { stableHtml: stableBlocks.join(""), tailHtml };
}

test("renderMarkdown keeps nested fences inside markdown code blocks", async () => {
	const html = await renderMarkdown(`\`\`\`markdown
---
description: Print the current time using bash
argument-hint: ""
category: general
---
Please run a bash command to output the current date and time.

Use:

\`\`\`bash
date
\`\`\`

Then return the command output directly.
\`\`\``);

	assert.match(html, /<pre/);
	assert.match(html, /language-markdown|shiki/);
	assert.match(html, /```bash/);
	assert.match(html, /Then return the command output directly\./);
	assert.doesNotMatch(
		html,
		/<p>Then return the command output directly\.<\/p>/,
	);
});

test("renderMarkdown supports safe README-style HTML", async () => {
	const html = await renderMarkdown(`<p align="center">
	<a href="https://cohub.run/"><img src="https://img.shields.io/badge/cohub-ready" alt="Cohub" width="800" /></a>
</p>

<p align="center"><em>Build with <code>@space</code>.</em></p>`);

	assert.match(html, /<p align="center">/);
	assert.match(
		html,
		/<a href="https:\/\/cohub\.run\/"[^>]*target="_blank"[^>]*>/,
	);
	assert.match(
		html,
		/<img src="https:\/\/img\.shields\.io\/badge\/cohub-ready" alt="Cohub" width="800">/,
	);
	assert.match(html, /<em>Build with <code>@space<\/code>\.<\/em>/);
});

test("renderMarkdown sanitizes unsafe source HTML", async () => {
	const html = await renderMarkdown(
		`<div id="cover" class="fixed" style="position:fixed" onclick="alert(1)">Safe</div>
<script>alert(2)</script>
<iframe src="https://example.com"></iframe>
<img src="javascript:alert(3)" onerror="alert(4)">
<a href="data:text/html,bad">bad</a>
Before <svg onload="alert(5)">unsafe</svg> after`,
	);

	assert.match(html, /<div>Safe<\/div>/);
	assert.match(html, /<img>/);
	assert.match(html, /<a>bad<\/a>/);
	assert.match(html, /Before\s+after/);
	assert.doesNotMatch(html, /unsafe/);
	assert.doesNotMatch(
		html,
		/<(?:script|iframe|svg)\b|\s(?:class|data-|href|id|onerror|onclick|src|style)=/,
	);
});

test("renderMarkdown allows web and workspace URLs in source HTML", async () => {
	const html = await renderMarkdown(`<a href="docs/readme.md">Docs</a>
<a href="../README.md#start">Parent</a>
<a href="/workspace/file.md">Workspace</a>
<a href="//cohub.run/docs">Web</a>
<img src="assets/preview.png" alt="Preview">`);

	assert.match(html, /href="docs\/readme\.md"/);
	assert.match(html, /href="\.\.\/README\.md#start"/);
	assert.match(html, /href="\/workspace\/file\.md"/);
	assert.match(html, /href="\/\/cohub\.run\/docs"/);
	assert.match(html, /src="assets\/preview\.png"/);
});

test("renderMarkdown treats file:///workspace URLs as workspace paths", async () => {
	const html = await renderMarkdown(
		"![a](file:///workspace/r/a.png) `file:///workspace/r/b.md` ![c](file:///etc/c.png)",
	);

	assert.match(html, /<img src="\/workspace\/r\/a\.png"/);
	assert.match(html, /<a href="\/workspace\/r\/b\.md"/);
	assert.match(html, /<img alt="c">/);
});

test("renderStreamingMarkdownSplit escapes source HTML in the live tail", async () => {
	const { stableHtml, tailHtml } = await renderSplit(
		"<h1>Bad Request</h1>\n\n<img src=x onerror=alert(1)>",
	);
	const html = `${stableHtml}${tailHtml}`;

	assert.match(html, /&lt;h1&gt;Bad Request&lt;\/h1&gt;/);
	assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
	assert.doesNotMatch(html, /<(?:h1|hr|img|svg|script)\b/);
});

test("renderMarkdown renders cohub ask fences as composer options", async () => {
	const html = await renderMarkdown(`\`\`\`cohub-ask
{
	"version": 1,
	"questions": [
		{
			"question": "How should we proceed?",
			"header": "Next step",
			"multiSelect": false,
			"options": [
				{
					"label": "Quick path",
					"description": "Ship the minimal renderer first.",
					"value": "Use the quick path."
				},
				{
					"label": "Full design",
					"description": "Define protocol and tests upfront.",
					"value": "Use the full design path."
				}
			]
		}
	]
}
\`\`\``);

	assert.match(html, /markdown-cohub-ask/);
	assert.match(html, /data-cohub-ask-option="true"/);
	assert.match(html, /data-cohub-ask-value="Use%20the%20quick%20path\."/);
	assert.doesNotMatch(html, /<pre class="shiki/);

	const invalid = await renderMarkdown(`\`\`\`cohub-ask
{"version":1,"questions":[]}
\`\`\``);
	assert.match(invalid, /<pre/);
	assert.match(invalid, /language-cohub-ask/);
	assert.doesNotMatch(invalid, /markdown-cohub-ask/);
});

test("renderStreamingMarkdownSplit keeps cohub ask fence streaming-safe", async () => {
	const source = `\`\`\`cohub-ask
{"version":1,"questions":[{"question":"Continue?","header":"Next","options":[{"label":"Yes","description":"Continue.","value":"Yes"},{"label":"No","description":"Stop.","value":"No"}]}]}
\`\`\``;
	const { stableHtml, tailHtml } = await renderSplit(source);

	assert.match(stableHtml, /<pre/);
	assert.match(stableHtml, /language-cohub-ask/);
	assert.doesNotMatch(stableHtml, /markdown-cohub-ask/);
	assert.equal(tailHtml, "");
});

test("renderStreamingMarkdownSplit renders code fences without shiki while streaming", async () => {
	const { stableHtml, tailHtml } = await renderSplit("```ts\nconst value = 1;");

	// Short source (< 140 chars) → everything in tail, stable empty
	assert.equal(stableHtml, "");
	assert.match(tailHtml, /data-streaming-code="true"/);
	assert.match(tailHtml, /const value = 1;/);
	assert.doesNotMatch(tailHtml, /shiki/);

	const closed = await renderSplit("```ts\nconst value = 1;\n```");
	assert.match(closed.stableHtml, /<pre/);
	assert.doesNotMatch(closed.stableHtml, /shiki/);
	assert.equal(closed.tailHtml, "");
});

test("splitStreamingStableMarkdown holds back unclosed inline code and bold", () => {
	const tail = `Tail paragraph ${"more ".repeat(30)}`;
	const isSplit = (stable: string) =>
		splitStreamingStableMarkdown(`${stable}\n\n${tail}`).stable !== "";

	assert.equal(isSplit("Use `a` and ``b`` here."), true);
	assert.equal(isSplit("Use ``a` here."), false);
	assert.equal(isSplit("Mix **a** and ***b*** here."), true);
	assert.equal(isSplit("Open ***a** here."), false);
	assert.equal(isSplit("Mix __a__ and ___b___ here."), true);
	assert.equal(isSplit("Open ___a__ here."), false);
});

test("renderStreamingMarkdownSplit renders very long tail as plain text", async () => {
	const source = `The answer starts with **bold and keeps going ${"word ".repeat(420)}`;
	const { stableHtml, tailHtml } = await renderSplit(source);

	assert.equal(stableHtml, "");
	assert.match(tailHtml, /markdown-streaming-tail/);
	assert.match(tailHtml, /\*\*bold/);
	assert.doesNotMatch(tailHtml, /<strong>/);
});

test("renderStreamingMarkdownSplit keeps settled chunks and lists intact", async () => {
	const intro = `Intro paragraph ${"words ".repeat(20)}`;
	const list = "1. first\n\n2. second";
	const tail = `Tail paragraph ${"more ".repeat(30)}`;
	const first = await renderStreamingMarkdownSplit(
		`${list}\n\n${intro}\n\n${tail}`,
	);
	const next = await renderStreamingMarkdownSplit(
		`${list}\n\n${intro}\n\n${tail}\n\n${tail}`,
		first,
	);

	assert.equal(first.stableBlocks.length, 2);
	assert.match(first.stableBlocks[0], /<ol>[\s\S]*second[\s\S]*<\/ol>/);
	assert.equal(next.stableBlocks[0], first.stableBlocks[0]);
	assert.equal(next.stableBlocks[1], first.stableBlocks[1]);
});

test("renderMarkdownBlocks keeps fenced code inside list items", () => {
	const ordered = renderMarkdownBlocks(
		"1. Step one:\n   ```bash\n   npm i\n   ```\n2. Step two",
	).blocks.join("");
	assert.match(ordered, /<li>Step one:<pre><code class="language-bash">/);
	assert.doesNotMatch(ordered, /<ol start="2">/);

	const loose = renderMarkdownBlocks(
		"- item\n\n  ```ts\n  const x = 1;\n\n  const y = 2;\n  ```\n\n  continued",
	).blocks.join("");
	assert.match(
		loose,
		/<li><p>item<\/p>\n<pre>[\s\S]*const y = 2;[\s\S]*<p>continued<\/p>\n<\/li>/,
	);
});

test("renderStreamingMarkdownSplit never settles a chunk inside a list's fence", async () => {
	const code = Array.from(
		{ length: 30 },
		(_, i) => `   const v${i} = ${i};`,
	).join("\n\n");
	const source = `${"Intro paragraph that is long enough. ".repeat(8)}\n\n1. Install:\n\n   \`\`\`ts\n${code}\n   \`\`\`\n\n2. Done.`;
	let streamed: StreamingMarkdownRender | undefined;
	for (let end = 7; end < source.length + 7; end += 7) {
		streamed = await renderStreamingMarkdownSplit(
			source.slice(0, end),
			streamed,
		);
		for (const chunk of streamed.stableSources)
			assert.equal((chunk.match(/^\s*```/gm)?.length ?? 0) % 2, 0, chunk);
	}
});

test("renderStreamingMarkdownSplit never moves settled text back into the tail", async () => {
	const source = Array.from(
		{ length: 24 },
		(_, i) =>
			`第${i}段。${"潮水涨上来，又退下去。".repeat(1 + ((i * 7) % 11))}`,
	).join("\n\n");
	let streamed: StreamingMarkdownRender | undefined;
	let settled = "";
	for (let end = 3; end < source.length + 3; end += 3) {
		streamed = await renderStreamingMarkdownSplit(
			source.slice(0, end),
			streamed,
		);
		const stable = streamed.stableSources.join("");
		assert.ok(stable.startsWith(settled), `retreated at ${end}`);
		settled = stable;
	}
});
