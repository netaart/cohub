import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTEXT_FILE_MAX_BYTES,
  contextFileOverflowBytes,
  isContextFilePath,
  isSkillScope,
  SKILL_SCOPES,
} from "./src/context-files.ts";

test("only root AGENTS.md and CLAUDE.md are context files", () => {
  assert.ok(isContextFilePath("AGENTS.md"));
  assert.ok(isContextFilePath("/CLAUDE.md"));
  assert.ok(!isContextFilePath(".agents/AGENTS.md"));
  assert.ok(!isContextFilePath("docs/AGENTS.md"));
});

test("overflow is measured in trimmed UTF-8 bytes", () => {
  assert.equal(contextFileOverflowBytes(`${"a".repeat(CONTEXT_FILE_MAX_BYTES)}\n\n`), null);
  assert.equal(contextFileOverflowBytes("汉".repeat(11_000)), 33_000);
});

test("isSkillScope narrows only exact canonical skill scopes", () => {
  assert.deepEqual(SKILL_SCOPES, ["platform", "mod", "user", "project"]);
  for (const scope of SKILL_SCOPES) {
    assert.ok(isSkillScope(scope));
  }
  for (const invalid of ["", "PROJECT", "workspace", null, undefined, 42]) {
    assert.ok(!isSkillScope(invalid));
  }
});
