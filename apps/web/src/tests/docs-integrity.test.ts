import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getDocsNavItems, getDocsNavTitle } from "#lib/docs/manifest.ts";
import { parseDocsFrontmatter, slugifyHeading } from "#lib/docs/parse.ts";
import type { DocsLocale } from "#lib/docs/types.ts";

const DOCS_ROOT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../../docs/product",
);
const LOCALES: readonly DocsLocale[] = ["en", "zh"];
const SEO_LEN_BOUNDS: Record<DocsLocale, readonly [number, number]> = {
	en: [150, 160],
	zh: [110, 150],
};

function walkMarkdownFiles(dir: string, base: string = dir): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...walkMarkdownFiles(full, base));
		} else if (entry.name.endsWith(".md")) {
			out.push(relative(base, full).replace(/\\/g, "/"));
		}
	}
	return out.sort();
}

function fileToSlug(rel: string): string {
	return rel === "index.md" ? "" : rel.replace(/\.md$/, "");
}

function stripFencedCodeBlocks(markdown: string): string {
	const out: string[] = [];
	let inFence = false;
	let fenceChar = "";
	let fenceLen = 0;
	for (const line of markdown.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!inFence) {
			const open = trimmed.match(/^(`{3,}|~{3,})/);
			if (open?.[1]) {
				inFence = true;
				fenceChar = open[1][0] ?? "`";
				fenceLen = open[1].length;
				continue;
			}
			out.push(line);
		} else if (
			trimmed.length >= fenceLen &&
			[...trimmed].every((ch) => ch === fenceChar)
		) {
			inFence = false;
			fenceChar = "";
			fenceLen = 0;
		}
	}
	return out.join("\n");
}

function stripInlineMarkdown(raw: string): string {
	return raw
		.replace(/\s+#+\s*$/, "")
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/<[^>]+>/g, "")
		.replace(/(\*\*|__)(.*?)\1/g, "$2")
		.replace(/(\*|_)(.*?)\1/g, "$2")
		.replace(/[*_~]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function extractHeadingAnchors(body: string): Set<string> {
	const anchors = new Set<string>();
	const used = new Map<string, number>();
	let countSoFar = 0;

	for (const line of stripFencedCodeBlocks(body).split(/\r?\n/)) {
		const match = line.match(/^#{2,3}\s+(.+)$/);
		if (!match?.[1]) continue;
		const text = stripInlineMarkdown(match[1]);
		if (!text) continue;
		let id = slugifyHeading(text) || `section-${countSoFar + 1}`;
		const count = used.get(id) ?? 0;
		used.set(id, count + 1);
		if (count > 0) id = `${id}-${count + 1}`;
		anchors.add(id);
		countSoFar += 1;
	}

	return anchors;
}

function decodeAnchor(rawFragment: string): string | null {
	if (!rawFragment) return null;
	try {
		return decodeURIComponent(rawFragment);
	} catch {
		return null;
	}
}

const localeTrees: Record<DocsLocale, string[]> = {
	en: walkMarkdownFiles(join(DOCS_ROOT, "en")),
	zh: walkMarkdownFiles(join(DOCS_ROOT, "zh")),
};

test("bilingual docs file tree matches manifest and localized titles", () => {
	const failures: string[] = [];
	const enSet = new Set(localeTrees.en);
	const zhSet = new Set(localeTrees.zh);

	for (const file of localeTrees.en) {
		if (!zhSet.has(file)) {
			failures.push(`en file missing in zh: ${file}`);
		}
	}
	for (const file of localeTrees.zh) {
		if (!enSet.has(file)) {
			failures.push(`zh file missing in en: ${file}`);
		}
	}

	const navItems = getDocsNavItems();
	const manifestFiles = [...navItems.map((item) => item.file)].sort();
	const manifestSet = new Set(manifestFiles);

	if (manifestSet.size !== manifestFiles.length) {
		failures.push("manifest contains duplicate file entries");
	}
	for (const file of localeTrees.en) {
		if (!manifestSet.has(file)) {
			failures.push(`doc file missing from manifest: ${file}`);
		}
	}
	for (const file of manifestFiles) {
		if (!enSet.has(file)) {
			failures.push(`manifest file missing in en: ${file}`);
		}
		if (!zhSet.has(file)) {
			failures.push(`manifest file missing in zh: ${file}`);
		}
	}

	for (const item of navItems) {
		for (const locale of LOCALES) {
			const title = getDocsNavTitle(item.slug, locale).trim();
			if (!title) {
				failures.push(
					`manifest nav item "${item.slug || "(index)"}" missing ${locale} title`,
				);
			}
		}
	}

	assert.deepEqual(failures, []);
});

test("every doc defines required frontmatter fields", () => {
	const failures: string[] = [];

	for (const locale of LOCALES) {
		for (const rel of localeTrees[locale]) {
			const label = `${locale}/${rel}`;
			const source = readFileSync(join(DOCS_ROOT, locale, rel), "utf8");
			const { frontmatter } = parseDocsFrontmatter(source);

			if (!frontmatter.title || frontmatter.title === "Untitled") {
				failures.push(`${label}: missing title`);
			}
			if (!frontmatter.description) {
				failures.push(`${label}: missing description`);
			}
			if (!frontmatter.seoDescription) {
				failures.push(`${label}: missing seoDescription`);
			}
		}
	}

	assert.deepEqual(failures, []);
});

test("every doc seoDescription stays within locale length bounds", () => {
	const failures: string[] = [];

	for (const locale of LOCALES) {
		const [minLen, maxLen] = SEO_LEN_BOUNDS[locale];
		for (const rel of localeTrees[locale]) {
			const label = `${locale}/${rel}`;
			const source = readFileSync(join(DOCS_ROOT, locale, rel), "utf8");
			const { frontmatter } = parseDocsFrontmatter(source);
			if (!frontmatter.seoDescription) continue;
			const len = [...frontmatter.seoDescription].length;
			if (len < minLen || len > maxLen) {
				failures.push(
					`${label}: seoDescription length ${len} outside ${minLen}-${maxLen}`,
				);
			}
		}
	}

	assert.deepEqual(failures, []);
});

test("internal docs links and heading anchors resolve in the same locale", () => {
	const failures: string[] = [];
	const slugSets: Record<DocsLocale, Set<string>> = {
		en: new Set(localeTrees.en.map(fileToSlug)),
		zh: new Set(localeTrees.zh.map(fileToSlug)),
	};
	const anchorsByPage = new Map<string, Set<string>>();
	const bodyByPage = new Map<string, string>();

	for (const locale of LOCALES) {
		for (const rel of localeTrees[locale]) {
			const slug = fileToSlug(rel);
			const source = readFileSync(join(DOCS_ROOT, locale, rel), "utf8");
			const { body } = parseDocsFrontmatter(source);
			const key = `${locale}/${slug}`;
			bodyByPage.set(key, body);
			anchorsByPage.set(key, extractHeadingAnchors(body));
		}
	}

	for (const locale of LOCALES) {
		for (const rel of localeTrees[locale]) {
			const label = `${locale}/${rel}`;
			const slug = fileToSlug(rel);
			const body = bodyByPage.get(`${locale}/${slug}`) ?? "";
			const scannable = stripFencedCodeBlocks(body).replace(/`[^`\n]+`/g, "");

			for (const match of scannable.matchAll(/\]\(([^)\s]+)(?:\s+[^)]*)?\)/g)) {
				const rawHref = match[1];
				if (!rawHref) continue;

				const hashIdx = rawHref.indexOf("#");
				const pathPart =
					(hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref).split("?")[0] ??
					"";
				const rawFragment = hashIdx >= 0 ? rawHref.slice(hashIdx + 1) : null;

				if (pathPart === "" && rawFragment !== null) {
					const decoded = decodeAnchor(rawFragment);
					const pageAnchors = anchorsByPage.get(`${locale}/${slug}`);
					if (!decoded || !pageAnchors?.has(decoded)) {
						failures.push(
							`${label}: broken same-page anchor ${rawHref}`,
						);
					}
					continue;
				}

				const isEnDocs = pathPart === "/docs" || pathPart.startsWith("/docs/");
				const isZhDocs =
					pathPart === "/zh/docs" || pathPart.startsWith("/zh/docs/");
				if (!isEnDocs && !isZhDocs) continue;

				const targetLocale: DocsLocale = isZhDocs ? "zh" : "en";
				if (targetLocale !== locale) {
					failures.push(
						`${label}: cross-locale docs link ${rawHref} (expected ${locale === "zh" ? "/zh/docs" : "/docs"})`,
					);
				}

				const normalizedPath = pathPart.replace(/\/+$/, "");
				const prefix = targetLocale === "zh" ? "/zh/docs" : "/docs";
				const targetSlug =
					normalizedPath === prefix ? "" : normalizedPath.slice(prefix.length + 1);

				if (!slugSets[targetLocale].has(targetSlug)) {
					failures.push(`${label}: broken internal link ${rawHref}`);
					continue;
				}

				if (rawFragment !== null) {
					const decoded = decodeAnchor(rawFragment);
					const targetAnchors = anchorsByPage.get(`${targetLocale}/${targetSlug}`);
					if (!decoded || !targetAnchors?.has(decoded)) {
						failures.push(
							`${label}: broken anchor ${rawHref} (missing #${decoded ?? rawFragment} in ${targetLocale}/${targetSlug || "index"})`,
						);
					}
				}
			}
		}
	}

	assert.deepEqual(failures, []);
});

test("no product doc mentions neta.art", () => {
	const failures: string[] = [];

	for (const rel of walkMarkdownFiles(DOCS_ROOT)) {
		const source = readFileSync(join(DOCS_ROOT, rel), "utf8");
		if (source.includes("neta.art")) {
			failures.push(`${rel}: contains "neta.art"`);
		}
	}

	assert.deepEqual(failures, []);
});
