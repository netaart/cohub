import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadSkillsFromDirectory } from "./skills.js";

const SHIPPED_SKILLS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../skills",
);

test("every shipped repository skill directory parses cleanly with distinct name and concise description", async () => {
  if (!existsSync(SHIPPED_SKILLS_DIR)) return;
  const expectedDirs = readdirSync(SHIPPED_SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();

  const { content } = await loadSkillsFromDirectory({
    dir: SHIPPED_SKILLS_DIR,
    sandboxDir: "/mods/cohub_base/.agents/skills",
    scope: "mod",
  });

  assert.deepEqual(
    content.skills.map((skill) => skill.name),
    expectedDirs,
  );

  for (const skill of content.skills) {
    assert.ok(skill.description.trim().length >= 20, `${skill.name}: concise description required`);
    assert.ok(skill.content.trim().length > 0, `${skill.name}: SKILL.md body must not be empty`);
  }
});
