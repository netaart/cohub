import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { marked } from "marked";
import { COMMANDS, registerCommands } from "../src/command-index.js";
import { createProgram } from "../src/program.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SHELL_LANGS = new Set(["", "bash", "sh", "shell", "zsh", "console", "text"]);
const HIDDEN_PRODUCT_DOC_COMMANDS: ReadonlyArray<readonly string[]> = [
  ["spaces", "prompt"],
  ["spaces", "send"],
  ["apps", "release"],
  ["desktop", "ui"],
  ["boards", "browser-daemon"],
  ["spaces", "sessions", "index"],
  ["spaces", "sessions", "window"],
  ["channels"],
  ["host"],
];

function walkMarkdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMarkdownFiles(full));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

function findSubcommand(cmd: Command, name: string): Command | undefined {
  return cmd.commands.find((c) => c.name() === name || c.aliases().includes(name));
}

function commandAcceptsOption(chain: readonly Command[], flag: string): boolean {
  const clean = flag.split("=")[0] ?? flag;
  if (clean === "-h" || clean === "--help" || clean === "-v" || clean === "--version") {
    return true;
  }
  for (const cmd of chain) {
    if ((cmd as unknown as { _allowUnknownOption?: boolean })._allowUnknownOption) {
      return true;
    }
    for (const opt of cmd.options) {
      if (opt.short === clean || opt.long === clean) return true;
    }
  }
  return false;
}

async function buildLiveCliProgram(): Promise<Command> {
  const program = createProgram();
  await registerCommands(program, COMMANDS);
  program.command("run").allowUnknownOption(true);
  return program;
}

function validateMarkdownCliCommands(
  program: Command,
  files: readonly string[],
  options: { rejectHiddenCommands: boolean },
): string[] {
  const failures: string[] = [];

  for (const absFile of files) {
    const rel = relative(REPO_ROOT, absFile).replace(/\\/g, "/");
    const tokens = marked.lexer(readFileSync(absFile, "utf8"));
    marked.walkTokens(tokens, (token) => {
      if (token.type !== "code") return;
      const lang = (token.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (!SHELL_LANGS.has(lang)) return;

      const lines = token.text.split(/\r?\n/);
      let continued = "";
      for (const rawLine of lines) {
        const stripped = rawLine.replace(/\s+#.*$/, "").trim();
        if (!stripped || stripped.startsWith("#")) continue;
        if (stripped.endsWith("\\")) {
          continued = `${continued} ${stripped.slice(0, -1).trim()}`.trim();
          continue;
        }
        const fullCmd = `${continued} ${stripped}`.trim();
        continued = "";

        for (const segment of fullCmd.split(/\||&&/)) {
          const match = segment
            .trim()
            .match(
              /^(?:\$\s+)?(?:(?:timeout\s+\d+\s+)?(?:env\s+(?:-u\s+\S+\s+)*)?(?:[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+)*)?cohub(?:\s+(.*))?$/,
            );
          if (!match) continue;

          const rawTokens =
            (match[1] ?? "").match(/"[^"]*"|'[^']*'|<\s*[^>]+\s*>|\S+/g) ?? [];
          let current: Command = program;
          const chain: Command[] = [program];
          const subcommandPath: string[] = [];
          const unknownFlags: string[] = [];

          let i = 0;
          while (i < rawTokens.length) {
            const tok = rawTokens[i];
            if (!tok) break;
            if (
              tok === "--" ||
              tok === ">" ||
              tok === "<" ||
              tok.startsWith(">") ||
              tok === "…" ||
              tok === "..."
            ) {
              break;
            }
            if (tok.startsWith("-")) {
              if (tok === "-" || tok.startsWith("-<")) {
                i += 1;
                continue;
              }
              if (!commandAcceptsOption(chain, tok)) {
                unknownFlags.push(tok);
              }
              const optName = tok.split("=")[0] ?? tok;
              const hasEq = tok.includes("=");
              const matchedOpt = chain
                .flatMap((c) => c.options)
                .find((o) => o.short === optName || o.long === optName);
              const nextToken = rawTokens[i + 1];
              if (
                matchedOpt &&
                !hasEq &&
                (matchedOpt.required ||
                  (matchedOpt.optional &&
                    nextToken !== undefined &&
                    !nextToken.startsWith("-")))
              ) {
                i += 2;
                continue;
              }
              i += 1;
              continue;
            }

            const sub = findSubcommand(current, tok);
            if (sub) {
              current = sub;
              chain.push(sub);
              subcommandPath.push(sub.name());
              i += 1;
              continue;
            }

            if (current === program && tok !== "help" && !tok.startsWith("<")) {
              failures.push(
                `${rel}: unknown root CLI subcommand "${tok}" in \`${fullCmd}\``,
              );
              break;
            }
            if (
              current.commands.length > 0 &&
              current.registeredArguments.length === 0 &&
              !tok.startsWith("<")
            ) {
              failures.push(
                `${rel}: unknown subcommand "${tok}" under "${chain.map((c) => c.name()).join(" ")}" in \`${fullCmd}\``,
              );
              break;
            }
            i += 1;
          }

          if (
            unknownFlags.length > 0 &&
            chain.map((c) => c.name()).join(" ") !== "cohub run"
          ) {
            failures.push(
              `${rel}: unknown option(s) ${unknownFlags.join(", ")} on "${chain.map((c) => c.name()).join(" ")}" in \`${fullCmd}\``,
            );
          }

          if (options.rejectHiddenCommands && subcommandPath.length > 0) {
            const hidden = HIDDEN_PRODUCT_DOC_COMMANDS.find((prefix) =>
              prefix.every((part, idx) => subcommandPath[idx] === part),
            );
            if (hidden) {
              failures.push(
                `${rel}: hidden CLI command "cohub ${hidden.join(" ")}" used in public product docs`,
              );
            }
          }
        }
      }
    });
  }

  return failures;
}

test("shipped skills and CLI README match live Commander subcommands, options, and relative links", async () => {
  const program = await buildLiveCliProgram();
  const skillsDir = join(REPO_ROOT, "skills");
  const skillFiles = existsSync(skillsDir) ? walkMarkdownFiles(skillsDir) : [];
  const cliReadme = join(REPO_ROOT, "packages/cli/README.md");
  const targetFiles = existsSync(cliReadme) ? [...skillFiles, cliReadme] : skillFiles;
  const failures = validateMarkdownCliCommands(
    program,
    targetFiles,
    { rejectHiddenCommands: false },
  );

  for (const absFile of skillFiles) {
    const rel = relative(REPO_ROOT, absFile).replace(/\\/g, "/");
    const dir = dirname(absFile);
    const tokens = marked.lexer(readFileSync(absFile, "utf8"));
    marked.walkTokens(tokens, (token) => {
      if (token.type !== "link" || typeof token.href !== "string") return;
      const href = token.href.trim();
      if (!href || href.startsWith("#") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
        return;
      }
      const cleanPath = (href.split("#")[0] ?? "").split("?")[0] ?? "";
      if (cleanPath && !existsSync(resolve(dir, cleanPath))) {
        failures.push(`${rel}: broken relative skill link "${href}"`);
      }
    });
  }

  assert.deepEqual(failures, []);
});

test("product documentation CLI examples match live Commander tree and omit hidden commands", async () => {
  const program = await buildLiveCliProgram();
  const productDocFiles = [
    ...walkMarkdownFiles(join(REPO_ROOT, "docs/product/en")),
    ...walkMarkdownFiles(join(REPO_ROOT, "docs/product/zh")),
  ];
  const failures = validateMarkdownCliCommands(program, productDocFiles, {
    rejectHiddenCommands: true,
  });
  assert.deepEqual(failures, []);
});
