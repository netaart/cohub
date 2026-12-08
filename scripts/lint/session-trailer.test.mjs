import assert from "node:assert/strict";
import { test } from "node:test";
import { appendSessionTrailer, formatSessionTrailer } from "../git/session-trailer.mjs";

test("formatSessionTrailer builds URL only when both space and session env vars exist", () => {
  assert.equal(formatSessionTrailer({}), null);
  assert.equal(formatSessionTrailer({ COHUB_SPACE_ID: "sp-1" }), null);
  assert.equal(
    formatSessionTrailer({ COHUB_SPACE_ID: "sp-1", COHUB_SESSION_ID: "se-2" }),
    "Cohub Session: https://cohub.live/spaces/sp-1/sessions/se-2",
  );
});

test("appendSessionTrailer appends trailer idempotently before git comment lines", () => {
  const env = { COHUB_SPACE_ID: "space-a", COHUB_SESSION_ID: "sess-b" };
  const input = "feat(cli): add filter\n\n# Please enter the commit message\n";
  const once = appendSessionTrailer(input, env);
  assert.equal(
    once,
    "feat(cli): add filter\n\nCohub Session: https://cohub.live/spaces/space-a/sessions/sess-b\n\n# Please enter the commit message\n",
  );
  assert.equal(appendSessionTrailer(once, env), once);
});

test("appendSessionTrailer skips merge commits and empty templates", () => {
  const env = { COHUB_SPACE_ID: "space-a", COHUB_SESSION_ID: "sess-b" };
  const mergeMsg = "Merge branch 'main'\n";
  assert.equal(appendSessionTrailer(mergeMsg, env, "merge"), mergeMsg);
  const emptyTemplate = "\n# Comment only\n";
  assert.equal(appendSessionTrailer(emptyTemplate, env), emptyTemplate);
});
