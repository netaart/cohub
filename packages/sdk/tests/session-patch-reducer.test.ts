import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionPatchReducer } from "../src/session-patch-reducer.js";

test("a late subscriber can append shell output to a positional snapshot", () => {
  const reducer = new SessionPatchReducer();
  const key = { sessionId: "chat", turnId: "turn" };
  reducer.applySnapshot({
    ...key,
    seq: 3,
    contentBlocks: [
      { type: "tool_use", id: "cmd", name: "bash", input: { command: "echo" } },
      { type: "tool_result", tool_use_id: "cmd", content: "0\n1\n", is_error: false },
    ],
    appendPath: "/message/content/blocks/1/content",
  });
  const result = reducer.applyPatch({ ...key, baseSeq: 3, seq: 4, ops: [{ v: "2\n" }] });
  assert.ok(result.applied);
  const output = result.state.contentBlocks[1];
  assert.equal(output?.type, "tool_result");
  assert.equal(output.content, "0\n1\n2\n");
});
