import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSessionTitleInput } from "./session-title-input.js";

test("parses a trimmed or null session title and rejects anything else", () => {
  assert.deepEqual(parseSessionTitleInput({ title: "  Project planning  " }), {
    success: true,
    title: "Project planning",
  });
  assert.deepEqual(parseSessionTitleInput({ title: null }), { success: true, title: null });
  assert.deepEqual(parseSessionTitleInput({}), { success: false });
  assert.deepEqual(parseSessionTitleInput({ title: 123 }), { success: false });
  assert.deepEqual(parseSessionTitleInput(null), { success: false });
});
