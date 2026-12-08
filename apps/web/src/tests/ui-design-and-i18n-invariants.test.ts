import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import { parse as parseSvelte } from "svelte/compiler";
import ts from "typescript";

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REPO_ROOT = resolve(WEB_ROOT, "../..");
const TRACKED_FILES = execFileSync(
	"git",
	["-C", REPO_ROOT, "ls-files", "--cached", "--others", "--exclude-standard"],
	{
		encoding: "utf8",
	},
)
	.trim()
	.split("\n")
	.filter((rel) => Boolean(rel) && existsSync(join(REPO_ROOT, rel)));

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const BANNED_RAW_PALETTE_TOKEN_RE =
	/^(?:[a-z0-9-]+:)*(?:text|bg|border)-(?:amber|cyan|indigo|purple)-\d+(?:\/\d+)?$/;
const BANNED_RAW_BW_TOKEN_RE =
	/^(?:[a-z0-9-]+:)*(?:text-white|bg-black|bg-white)$/;
const BANNED_TRANSITION_ALL_TOKEN_RE = /^(?:[a-z0-9-]+:)*transition-all$/;
const BANNED_EASE_IN_TOKEN_RE = /^(?:[a-z0-9-]+:)*ease-in$/;
const UI_COPY_ATTRIBUTES = new Set([
	"placeholder",
	"title",
	"aria-label",
	"alt",
]);

const ALLOWLISTED_BG_WHITE_FILES = new Set([
	"apps/web/src/lib/components/RenderedFilePreview.svelte",
]);

const ALLOWLISTED_CJK_BACKEND_FILES = new Set([
	"apps/agent/src/runtime/provider-errors.ts",
	"apps/agent/src/runtime/token-calibration.ts",
	"apps/gateway/src/channel-health.ts",
	"apps/gateway/src/providers/qq/api.ts",
	"packages/core/src/notifications/render.ts",
]);

test("Paraglide message catalogs maintain 100% key parity and English-only base locale", () => {
	const en = JSON.parse(
		readFileSync(join(WEB_ROOT, "messages/en.json"), "utf8"),
	) as Record<string, unknown>;
	const zh = JSON.parse(
		readFileSync(join(WEB_ROOT, "messages/zh-CN.json"), "utf8"),
	) as Record<string, unknown>;

	const enKeys = Object.keys(en).filter((k) => !k.startsWith("$"));
	const zhKeys = Object.keys(zh).filter((k) => !k.startsWith("$"));
	const enSet = new Set(enKeys);
	const zhSet = new Set(zhKeys);

	const missingInZh = enKeys.filter((k) => !zhSet.has(k));
	const missingInEn = zhKeys.filter((k) => !enSet.has(k));
	assert.deepEqual(missingInZh, []);
	assert.deepEqual(missingInEn, []);

	const cjkInEn = enKeys.filter(
		(k) =>
			k !== "settings_language_chinese" && CJK_RE.test(String(en[k] ?? "")),
	);
	assert.deepEqual(cjkInEn, []);
});

test("Svelte UI components enforce Paraglide i18n, semantic color tokens, and motion rules via Svelte/PostCSS AST", () => {
	const svelteFiles = TRACKED_FILES.filter(
		(rel) =>
			rel.startsWith("apps/web/src/") &&
			rel.endsWith(".svelte") &&
			!rel.startsWith("apps/web/src/tests/") &&
			!rel.startsWith("apps/web/src/routes/(public)/dev/"),
	);

	const failures: string[] = [];

	for (const rel of svelteFiles) {
		const source = readFileSync(join(REPO_ROOT, rel), "utf8");
		const isMarketing = rel.includes("/landing/");
		const isBoard = rel.includes("/board/");
		const allowBgWhite = ALLOWLISTED_BG_WHITE_FILES.has(rel);

		const ast = parseSvelte(source, { filename: rel, modern: true });

		const inspectClassTokens = (raw: string) => {
			for (const tok of raw.split(/\s+/).filter(Boolean)) {
				if (BANNED_TRANSITION_ALL_TOKEN_RE.test(tok)) {
					failures.push(
						`${rel}: banned utility "${tok}" (animate transform/opacity or colors explicitly)`,
					);
				}
				if (!isBoard && BANNED_EASE_IN_TOKEN_RE.test(tok)) {
					failures.push(
						`${rel}: banned utility "${tok}" (use ease-out or ease-drawer)`,
					);
				}
				if (!isMarketing) {
					if (BANNED_RAW_PALETTE_TOKEN_RE.test(tok)) {
						failures.push(
							`${rel}: raw Tailwind palette utility "${tok}" (use semantic theme tokens)`,
						);
					}
					if (BANNED_RAW_BW_TOKEN_RE.test(tok)) {
						if (allowBgWhite && tok.endsWith("bg-white")) continue;
						failures.push(
							`${rel}: raw "${tok}" utility (use semantic bg/text/brand tokens)`,
						);
					}
				}
			}
		};

		const walkTemplate = (node: unknown) => {
			if (!node || typeof node !== "object") return;
			const rec = node as Record<string, unknown>;
			if (rec.type === "Text" && typeof rec.data === "string") {
				if (CJK_RE.test(rec.data)) {
					failures.push(
						`${rel}: hardcoded CJK template text "${rec.data.trim().slice(0, 32)}"`,
					);
				}
			}
			if (rec.type === "Attribute" && typeof rec.name === "string") {
				const attrName = rec.name;
				const val = rec.value;
				const chunks = Array.isArray(val) ? val : [];
				for (const chunk of chunks) {
					if (
						chunk &&
						typeof chunk === "object" &&
						(chunk as { type?: string }).type === "Text"
					) {
						const textVal = String((chunk as { data?: string }).data ?? "");
						if (attrName === "class") {
							inspectClassTokens(textVal);
						}
						if (UI_COPY_ATTRIBUTES.has(attrName) && CJK_RE.test(textVal)) {
							failures.push(
								`${rel}: hardcoded CJK ${attrName}="${textVal.slice(0, 32)}"`,
							);
						}
						if (!isMarketing && /#ff3e00/i.test(textVal)) {
							failures.push(
								`${rel}: hardcoded brand hex #FF3E00 in attribute "${attrName}"`,
							);
						}
					}
				}
			}
			for (const [key, child] of Object.entries(rec)) {
				if (key === "parent") continue;
				if (Array.isArray(child)) {
					for (const item of child) walkTemplate(item);
				} else if (child && typeof child === "object") {
					walkTemplate(child);
				}
			}
		};

		walkTemplate(ast.fragment);

		if (ast.instance) {
			const scriptText = source.slice(ast.instance.start, ast.instance.end);
			const openTagEnd = scriptText.indexOf(">");
			const closeTagStart = scriptText.lastIndexOf("</script>");
			if (openTagEnd !== -1 && closeTagStart > openTagEnd) {
				const tsBody = scriptText.slice(openTagEnd + 1, closeTagStart);
				const sf = ts.createSourceFile(
					rel,
					tsBody,
					ts.ScriptTarget.Latest,
					true,
					ts.ScriptKind.TS,
				);
				let callsSetTimeout = false;
				let callsClearTimeout = false;
				let registersLifecycleTeardown = false;
				const visitScript = (node: ts.Node) => {
					if (ts.isCallExpression(node)) {
						const callee = node.expression.getText(sf);
						if (callee === "setTimeout" || callee === "window.setTimeout") {
							callsSetTimeout = true;
						}
						if (callee === "clearTimeout" || callee === "window.clearTimeout") {
							callsClearTimeout = true;
						}
						if (
							callee === "onDestroy" ||
							callee === "$effect" ||
							callee === "onMount"
						) {
							registersLifecycleTeardown = true;
						}
					}
					ts.forEachChild(node, visitScript);
				};
				visitScript(sf);
				if (
					callsSetTimeout &&
					callsClearTimeout &&
					!registersLifecycleTeardown
				) {
					failures.push(
						`${rel}: managed setTimeout/clearTimeout handle lacks component teardown ($effect or onDestroy)`,
					);
				}
			}
		}

		if (ast.css?.content?.styles) {
			const cssRoot = postcss.parse(ast.css.content.styles, { from: rel });
			cssRoot.walkDecls((decl) => {
				if (!isMarketing && /#ff3e00/i.test(decl.value)) {
					failures.push(
						`${rel}: hardcoded #FF3E00 in CSS "${decl.prop}: ${decl.value}"`,
					);
				}
				if (
					decl.prop === "transition" &&
					/(?:^|\s|,)all(?:\s|$)/.test(decl.value)
				) {
					failures.push(`${rel}: banned "transition: all" in CSS`);
				}
				if (
					!isBoard &&
					(decl.prop === "transition" ||
						decl.prop === "transition-timing-function" ||
						decl.prop === "animation" ||
						decl.prop === "animation-timing-function") &&
					/(?:^|[\s,])ease-in(?![-\w])/.test(decl.value)
				) {
					failures.push(`${rel}: banned "ease-in" timing function in CSS`);
				}
				if (decl.prop === "font-family" && /\bInter\b/i.test(decl.value)) {
					failures.push(`${rel}: banned Inter font-family in CSS`);
				}
			});
		}
	}

	const cssFiles = TRACKED_FILES.filter(
		(rel) =>
			rel.startsWith("apps/web/src/") &&
			rel.endsWith(".css") &&
			rel !== "apps/web/src/styles/themes/neta-pixel.css",
	);
	for (const rel of cssFiles) {
		const cssRoot = postcss.parse(readFileSync(join(REPO_ROOT, rel), "utf8"), {
			from: rel,
		});
		cssRoot.walkDecls((decl) => {
			if (
				decl.prop === "transition" &&
				/(?:^|\s|,)all(?:\s|$)/.test(decl.value)
			) {
				failures.push(`${rel}: banned "transition: all" in CSS`);
			}
			if (decl.prop === "font-family" && /\bInter\b/i.test(decl.value)) {
				failures.push(`${rel}: banned Inter font-family in CSS`);
			}
		});
	}

	assert.deepEqual(failures, []);
});

test("CLI, SDK, core packages, and backend services keep runtime string literals in English", () => {
	const failures: string[] = [];
	const targets = TRACKED_FILES.filter(
		(rel) =>
			rel.endsWith(".ts") &&
			!rel.endsWith(".d.ts") &&
			!rel.endsWith(".test.ts") &&
			!rel.includes("/tests/") &&
			!ALLOWLISTED_CJK_BACKEND_FILES.has(rel) &&
			(/^packages\/[^/]+\/src\//.test(rel) ||
				/^apps\/(?:api|agent|worker|gateway)\/src\//.test(rel)),
	);

	for (const rel of targets) {
		const sourceText = readFileSync(join(REPO_ROOT, rel), "utf8");
		if (!CJK_RE.test(sourceText)) continue;
		const sf = ts.createSourceFile(
			rel,
			sourceText,
			ts.ScriptTarget.Latest,
			true,
			ts.ScriptKind.TS,
		);

		const visit = (node: ts.Node) => {
			if (
				ts.isStringLiteral(node) ||
				ts.isNoSubstitutionTemplateLiteral(node) ||
				ts.isTemplateHead(node) ||
				ts.isTemplateMiddle(node) ||
				ts.isTemplateTail(node)
			) {
				if (CJK_RE.test(node.text)) {
					const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
					failures.push(
						`${rel}:${pos.line + 1}: non-English literal "${node.text.slice(0, 40)}"`,
					);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}

	assert.deepEqual(failures, []);
});
