import assert from "node:assert/strict";
import { test } from "node:test";
import { versionedTurnObjectKey } from "./turn-object-storage.js";

test("a rewritten turn object gets a new key for new content", () => {
  const key = "spaces/s/sessions/c/turns/t/intermediate/messages.json";
  const before = versionedTurnObjectKey(key, { cost: 100 });
  assert.match(before, /^spaces\/s\/sessions\/c\/turns\/t\/intermediate\/messages\.[0-9a-f]{16}\.json$/);
  assert.equal(versionedTurnObjectKey(key, { cost: 100 }), before);
  assert.notEqual(versionedTurnObjectKey(key, { cost: 2 }), before);
});
