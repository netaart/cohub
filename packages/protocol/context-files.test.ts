import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTEXT_FILE_MAX_BYTES, contextFileOverflowBytes, isContextFilePath } from "./src/context-files.ts";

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
