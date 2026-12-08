import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TRACKED_FILES = execFileSync("git", ["-C", REPO_ROOT, "ls-files"], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .filter(Boolean);
const TRACKED_SET = new Set(TRACKED_FILES);

test("tracked files never include local deploy secrets, values.yaml, or inline URL credentials", () => {
  const failures = [];
  for (const rel of TRACKED_FILES) {
    if (/^deploy\/.*\/values\.yaml$/.test(rel)) {
      failures.push(`${rel}: tracked values.yaml must remain untracked`);
    }
    if (/^deploy\/.*\/secrets\.yaml$/.test(rel)) {
      failures.push(`${rel}: tracked secrets.yaml must remain untracked`);
    }
    if (rel === ".npmrc.local" || rel === ".env" || /^apps\/[^/]+\/\.env$/.test(rel)) {
      failures.push(`${rel}: local env/auth file must remain untracked`);
    }
  }

  for (const rel of TRACKED_FILES.filter((f) => f === ".npmrc" || f.endsWith("package.json"))) {
    const text = readFileSync(join(REPO_ROOT, rel), "utf8");
    if (/_authToken\s*=\s*[^\s$]+/.test(text)) {
      failures.push(`${rel}: hardcoded _authToken detected`);
    }
    if (/https?:\/\/[^/\s:@]+:[^/\s@]+@/.test(text)) {
      failures.push(`${rel}: URL with embedded credentials detected`);
    }
  }

  assert.deepEqual(failures, []);
});

test("changesets reference valid workspace packages", () => {
  const workspacePackageNames = new Set();
  for (const rel of TRACKED_FILES.filter((f) => f.endsWith("package.json"))) {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, rel), "utf8"));
    if (typeof pkg.name === "string" && pkg.name.length > 0) {
      workspacePackageNames.add(pkg.name);
    }
  }

  const failures = [];
  const changesets = TRACKED_FILES.filter(
    (f) => f.startsWith(".changeset/") && f.endsWith(".md") && f !== ".changeset/README.md",
  );

  for (const rel of changesets) {
    const raw = readFileSync(join(REPO_ROOT, rel), "utf8");
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) {
      failures.push(`${rel}: missing changeset frontmatter`);
      continue;
    }
    const [, header = "", body = ""] = match;
    for (const line of header.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const pkgMatch = trimmed.match(/^["']?([^"':]+)["']?\s*:\s*(major|minor|patch)$/);
      if (!pkgMatch?.[1] || !workspacePackageNames.has(pkgMatch[1])) {
        failures.push(`${rel}: unknown workspace package in header "${trimmed}"`);
      }
    }
    if (!body.trim()) {
      failures.push(`${rel}: changeset summary body must not be empty`);
    }
  }

  assert.deepEqual(failures, []);
});

test("local relative links in repository README, AGENTS, and skill markdown files resolve", () => {
  const mdTargets = TRACKED_FILES.filter(
    (f) =>
      f === "AGENTS.md" ||
      f === "README.md" ||
      f === "README.zh-CN.md" ||
      f === "SECURITY.md" ||
      f.startsWith("skills/") ||
      (/^(?:apps|packages|cohub-apps|deploy)\/.*README\.md$/.test(f) && !f.includes("/fixtures/")),
  );

  const failures = [];
  for (const rel of mdTargets) {
    const abs = join(REPO_ROOT, rel);
    const dir = dirname(abs);
    const tokens = marked.lexer(readFileSync(abs, "utf8"));
    marked.walkTokens(tokens, (token) => {
      if (token.type !== "link" || typeof token.href !== "string") return;
      const href = token.href.trim();
      if (
        !href ||
        href.startsWith("#") ||
        href.startsWith("/") ||
        /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)
      ) {
        return;
      }
      const cleanPath = (href.split("#")[0] ?? "").split("?")[0] ?? "";
      if (!cleanPath) return;
      const targetAbs = resolve(dir, cleanPath);
      const targetRel = targetAbs.startsWith(`${REPO_ROOT}/`)
        ? targetAbs.slice(REPO_ROOT.length + 1)
        : null;
      if (!existsSync(targetAbs) && (!targetRel || !TRACKED_SET.has(targetRel))) {
        failures.push(`${rel}: broken local link "${href}"`);
      }
    });
  }

  assert.deepEqual(failures, []);
});
