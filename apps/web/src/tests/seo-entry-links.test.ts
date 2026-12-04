import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { markSeoWorkerLinks, parseDocsFrontmatter } from "#lib/docs/parse.ts";
import { renderMarkdown } from "#lib/markdown.ts";

const DOCS_ROOT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../../docs/product",
);

function parseAnchors(html: string): {
	attrs: string;
	href: string;
	rel: string | null;
	target: string | null;
	text: string;
}[] {
	const anchors: {
		attrs: string;
		href: string;
		rel: string | null;
		target: string | null;
		text: string;
	}[] = [];
	for (const match of html.matchAll(/<a(\s[^>]*)>([\s\S]*?)<\/a>/gi)) {
		const attrs = match[1] ?? "";
		const href = attrs.match(/\shref="([^"]+)"/i)?.[1] ?? "";
		const rel = attrs.match(/\srel="([^"]+)"/i)?.[1] ?? null;
		const target = attrs.match(/\starget="([^"]+)"/i)?.[1] ?? null;
		const text = (match[2] ?? "").replace(/<[^>]+>/g, "");
		anchors.push({ attrs, href, rel, target, text });
	}
	return anchors;
}

test("markSeoWorkerLinks marks all target EN and ZH SEO Worker paths without setting target", () => {
	const targetPaths = [
		"/use-cases/multiplayer-ai-chat",
		"/zh/use-cases/multiplayer-ai-chat",
		"/use-cases/publish-app-from-ai-sandbox",
		"/zh/use-cases/publish-app-from-ai-sandbox",
		"/guides/self-host-cohub",
		"/zh/guides/self-host-cohub",
		"/guides/ai-agent-sandbox",
		"/zh/guides/ai-agent-sandbox",
		"/guides/ai-agent-cli",
		"/zh/guides/ai-agent-cli",
		"/features",
		"/zh/features",
		"/features/space-hooks",
		"/zh/features/space-hooks",
		"/updates",
	];

	for (const path of targetPaths) {
		const out = markSeoWorkerLinks(`<a href="${path}">label</a>`);
		const anchors = parseAnchors(out);
		assert.equal(anchors.length, 1);
		assert.equal(anchors[0]?.href, path);
		assert.equal(anchors[0]?.rel, "external");
		assert.equal(anchors[0]?.target, null);
	}

	const appDocLink = markSeoWorkerLinks(
		'<a href="/docs/extend/hooks-and-webhooks">Hooks</a>',
	);
	assert.equal(
		appDocLink,
		'<a href="/docs/extend/hooks-and-webhooks">Hooks</a>',
	);
});

test("product docs render all 10 SEO entry links with rel=external and no target=_blank", async () => {
	const expectedByFile: Record<string, { href: string; text: string }[]> = {
		"en/index.md": [
			{ href: "/guides/ai-agent-sandbox", text: "cloud Sandbox" },
			{
				href: "/use-cases/publish-app-from-ai-sandbox",
				text: "Publish a file, .board, directory, or port as an App",
			},
			{ href: "/features/space-hooks", text: "Space Hooks" },
			{ href: "/features", text: "Features" },
		],
		"zh/index.md": [
			{ href: "/zh/guides/ai-agent-sandbox", text: "云端 Sandbox" },
			{
				href: "/zh/use-cases/publish-app-from-ai-sandbox",
				text: "将单文件、.board、目录或端口发布为 App",
			},
			{ href: "/zh/features/space-hooks", text: "Space Hooks" },
			{ href: "/zh/features", text: "功能" },
		],
		"en/developers/cli.md": [
			{
				href: "/guides/ai-agent-cli",
				text: "drive an AI agent in a Space from your terminal",
			},
		],
		"zh/developers/cli.md": [
			{
				href: "/zh/guides/ai-agent-cli",
				text: "在终端里驱动 Space 里的 AI Agent",
			},
		],
	};

	for (const [relPath, expectedLinks] of Object.entries(expectedByFile)) {
		const source = readFileSync(join(DOCS_ROOT, relPath), "utf8");
		const { body } = parseDocsFrontmatter(source);
		const html = markSeoWorkerLinks(await renderMarkdown(body));
		const anchors = parseAnchors(html);

		for (const expected of expectedLinks) {
			const found = anchors.find((a) => a.href === expected.href);
			assert.ok(found, `${relPath}: missing link to ${expected.href}`);
			assert.equal(
				found.text,
				expected.text,
				`${relPath}: text mismatch for ${expected.href}`,
			);
			assert.equal(
				found.rel,
				"external",
				`${relPath}: rel mismatch for ${expected.href}`,
			);
			assert.equal(
				found.target,
				null,
				`${relPath}: unexpected target for ${expected.href}`,
			);
		}
	}
});
