import assert from "node:assert/strict";
import test from "node:test";
import { executionSourceOf } from "./src/connections.js";
import {
  isSpaceHooksConfigPath,
  shouldRefreshSpaceHooksCache,
} from "./src/space-hooks.js";

test("isSpaceHooksConfigPath matches the hooks directory and files under it", () => {
  assert.equal(isSpaceHooksConfigPath(".cohub/hooks"), true);
  assert.equal(isSpaceHooksConfigPath(".cohub/hooks/on-fs.yml"), true);
  assert.equal(isSpaceHooksConfigPath("./.cohub/hooks/on-fs.yml"), true);
  assert.equal(isSpaceHooksConfigPath("/.cohub/hooks/on-fs.yml"), true);
  assert.equal(isSpaceHooksConfigPath(".cohub/hooks\\on-fs.yml"), true);
  assert.equal(isSpaceHooksConfigPath("src/a.ts"), false);
  assert.equal(isSpaceHooksConfigPath(".cohub/other.yml"), false);
});

test("shouldRefreshSpaceHooksCache treats workspace.ready and hook file changes as refresh", () => {
  assert.equal(shouldRefreshSpaceHooksCache({ type: "space.workspace.ready" }), true);
  assert.equal(
    shouldRefreshSpaceHooksCache({
      type: "space.fs.changed",
      paths: [".cohub/hooks/on-fs.yml"],
    }),
    true,
  );
  assert.equal(
    shouldRefreshSpaceHooksCache({
      type: "space.fs.changed",
      paths: ["src/a.ts"],
    }),
    false,
  );
  assert.equal(
    shouldRefreshSpaceHooksCache({
      type: "space.fs.changed",
      paths: [],
    }),
    false,
  );
  assert.equal(shouldRefreshSpaceHooksCache({ type: "session.turn.finalized" }), false);
  assert.equal(shouldRefreshSpaceHooksCache({ type: "checkpoint.created" }), false);
});

test("a run that merges in text written outside Cohub answers for that turn's source", () => {
  assert.equal(executionSourceOf(["web_app"]), "web_app");
  assert.equal(executionSourceOf(["cli", "web_app"]), "web_app");
  assert.equal(executionSourceOf(["connection_hook", "web_app"]), "connection_hook");
  assert.equal(executionSourceOf(["connection_hook", "feishu", "web_app"]), "feishu");
  assert.equal(executionSourceOf(["web_app", undefined]), null);
});
