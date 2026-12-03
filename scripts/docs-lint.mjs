// CLI-ONLY check for product docs (manual local gate).
//
// This script checks CLI commands ONLY: it validates every `cohub ...`
// subcommand in fenced shell blocks against `cohub --help` and rejects hidden
// commands (requires `cohub` CLI on PATH; exits 2 if missing).
//
// It does NOT check frontmatter, seoDescription lengths, internal links &
// #anchors, bilingual file-tree parity, manifest sync, or brand rules — those
// live in apps/web/src/tests/docs-integrity.test.ts and run in CI via
// `pnpm --filter web test`.
//
// Flags: --strict promotes warnings to errors; --lengths prints seoDescription lengths.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const strict = process.argv.includes("--strict");
const showLengths = process.argv.includes("--lengths");
const docsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "docs", "product");
const HIDDEN = [
  ["spaces", "prompt"], ["spaces", "send"], ["apps", "release"], ["desktop", "ui"],
  ["boards", "browser-daemon"], ["spaces", "sessions", "index"], ["spaces", "sessions", "window"],
  ["channels"], ["host"],
];
const VAL_FLAGS = new Set(["-s", "--space", "--base-url"]);
const SHELL_LANGS = new Set(["", "bash", "sh", "shell", "zsh", "console", "text"]);

function walkMd(dir, base = dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkMd(full, base));
    else if (e.name.endsWith(".md")) out.push(relative(base, full).replace(/\\/g, "/"));
  }
  return out.sort();
}

function parseSeoDescription(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return "";
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    if (line.slice(0, i).trim() !== "seoDescription") continue;
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    return val;
  }
  return "";
}

function loadCliCommands() {
  let help;
  try {
    help = execFileSync("cohub", ["--help"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (err?.code === "ENOENT") {
      console.error("docs-lint: `cohub` CLI not found on PATH; install or add it to PATH before running.");
      process.exit(2);
    }
    throw err;
  }
  const cmds = new Set();
  let section = "";
  for (const line of help.split(/\r?\n/)) {
    if (/^[A-Za-z][A-Za-z ]*:$/.test(line)) { section = line.slice(0, -1); continue; }
    if (section === "Commands") {
      const m = line.match(/^  ([a-z][a-z0-9|-]*)(?:\s|$)/);
      if (m) for (const name of m[1].split("|")) cmds.add(name);
    } else if (section === "Common commands") {
      const m = line.match(/^  cohub\s+([a-z][a-z0-9-]*)(?:\s|$)/);
      if (m) cmds.add(m[1]);
    }
  }
  return cmds;
}

function extractCliTokens(line) {
  const m = line.trim().match(/^(?:\$\s+)?(?:(?:[A-Z_][A-Z0-9_]*=\S+\s+)|(?:[^#\n]*\|\s*))?cohub(?:\s+(.*))?$/);
  if (!m) return null;
  const raw = (m[1] ?? "").replace(/\s+#.*$/, "").trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "--") break;
    if (VAL_FLAGS.has(raw[i])) { i++; continue; }
    if (!raw[i].startsWith("-")) out.push(raw[i]);
  }
  return out;
}

const cliCommands = loadCliCommands();
const errors = [];
const warnings = [];
const add = (warnOnly, msg) => (warnOnly && !strict ? warnings : errors).push(msg);
const trees = { en: walkMd(join(docsRoot, "en")), zh: walkMd(join(docsRoot, "zh")) };

for (const loc of ["en", "zh"]) {
  for (const rel of trees[loc]) {
    const label = `${loc}/${rel}`;
    const src = readFileSync(join(docsRoot, loc, rel), "utf8");
    if (showLengths) {
      const seoLen = [...parseSeoDescription(src)].length;
      console.log(`${label}: ${seoLen}`);
    }

    let inFence = false;
    let fenceLang = "";
    src.split(/\r?\n/).forEach((line, idx) => {
      const fence = line.trim().match(/^```(\S*)/);
      if (fence) { inFence = !inFence; fenceLang = inFence ? fence[1].toLowerCase() : ""; return; }
      if (!inFence || !SHELL_LANGS.has(fenceLang)) return;
      const toks = extractCliTokens(line);
      if (!toks?.length) return;
      if (!cliCommands.has(toks[0])) {
        add(true, `[cli] ${label}:${idx + 1}: unknown subcommand "${toks[0]}"`);
        return;
      }
      const hidden = HIDDEN.find((h) => h.every((t, i) => toks[i] === t));
      if (hidden) add(true, `[cli] ${label}:${idx + 1}: hidden command "${hidden.join(" ")}"`);
    });
  }
}

for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
const summaryDetails = [];
if (warnings.length > 0) summaryDetails.push(`${warnings.length} warning(s)`);
if (strict) summaryDetails.push("strict");
const summarySuffix = summaryDetails.length > 0 ? ` (${summaryDetails.join(", ")})` : "";
console.log(`CLI: ${errors.length} error(s) across ${trees.en.length + trees.zh.length} docs${summarySuffix}`);
process.exit(errors.length > 0 ? 1 : 0);
