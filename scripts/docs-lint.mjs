// Product docs lint gate (--strict makes length/CLI checks errors; --lengths prints seoDescription lengths).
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

function parseFrontmatter(src) {
  const fm = { title: "", description: "", seoDescription: "" };
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return fm;
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (key in fm) fm[key] = val;
  }
  return fm;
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
const toSlug = (rel) => (rel === "index.md" ? "" : rel.replace(/\.md$/, ""));

const trees = { en: walkMd(join(docsRoot, "en")), zh: walkMd(join(docsRoot, "zh")) };
const slugSets = { en: new Set(trees.en.map(toSlug)), zh: new Set(trees.zh.map(toSlug)) };

for (const s of slugSets.en) if (!slugSets.zh.has(s)) errors.push(`[parity] en slug missing in zh: ${s || "(index)"}`);
for (const s of slugSets.zh) if (!slugSets.en.has(s)) errors.push(`[parity] zh slug missing in en: ${s || "(index)"}`);

for (const rel of walkMd(docsRoot)) {
  if (readFileSync(join(docsRoot, rel), "utf8").includes("neta.art")) {
    errors.push(`[brand] ${rel}: contains "neta.art"`);
  }
}

for (const loc of ["en", "zh"]) {
  const [minLen, maxLen] = loc === "en" ? [150, 160] : [110, 150];
  for (const rel of trees[loc]) {
    const label = `${loc}/${rel}`;
    const src = readFileSync(join(docsRoot, loc, rel), "utf8");
    const fm = parseFrontmatter(src);
    for (const k of ["title", "description", "seoDescription"]) {
      if (!fm[k]) errors.push(`[frontmatter] ${label}: missing ${k}`);
    }
    const seoLen = [...fm.seoDescription].length;
    if (showLengths) console.log(`${label}: ${seoLen}`);
    if (fm.seoDescription && (seoLen < minLen || seoLen > maxLen)) {
      add(true, `[seo-len] ${label}: seoDescription length ${seoLen} outside ${minLen}-${maxLen}`);
    }

    let inFence = false;
    let fenceLang = "";
    const plainLines = [];
    src.split(/\r?\n/).forEach((line, idx) => {
      const fence = line.trim().match(/^```(\S*)/);
      if (fence) { inFence = !inFence; fenceLang = inFence ? fence[1].toLowerCase() : ""; return; }
      if (!inFence) { plainLines.push(line); return; }
      if (!SHELL_LANGS.has(fenceLang)) return;
      const toks = extractCliTokens(line);
      if (!toks?.length) return;
      if (!cliCommands.has(toks[0])) {
        add(true, `[cli] ${label}:${idx + 1}: unknown subcommand "${toks[0]}"`);
        return;
      }
      const hidden = HIDDEN.find((h) => h.every((t, i) => toks[i] === t));
      if (hidden) add(true, `[cli] ${label}:${idx + 1}: hidden command "${hidden.join(" ")}"`);
    });

    for (const m of plainLines.join("\n").matchAll(/\]\((\/(?:zh\/)?docs(?:\/[^)#?\s]*)?)(?:[?#][^)\s]*)?\)/g)) {
      const href = m[1].replace(/\/+$/, "");
      const targetLoc = href.startsWith("/zh/docs") ? "zh" : "en";
      const prefix = targetLoc === "zh" ? "/zh/docs" : "/docs";
      const slug = href === prefix ? "" : href.slice(prefix.length + 1);
      if (!slugSets[targetLoc].has(slug)) errors.push(`[link] ${label}: broken internal link ${m[1]}`);
    }
  }
}

for (const w of warnings) console.log(`WARN  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
console.log(`Summary: ${errors.length} error(s), ${warnings.length} warning(s) (${trees.en.length + trees.zh.length} docs checked${strict ? ", strict" : ""})`);
process.exit(errors.length > 0 ? 1 : 0);
