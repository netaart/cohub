import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { buildPromptHookCommand, encodePromptHookInput } from "../prompt-hook-command.js";

test("prompt hook input reaches the script on stdin, exit codes survive and the env chunks are gone", () => {
  const input = JSON.stringify({ text: "x".repeat(300 * 1024), quote: "it's \"fine\"" });
  const chunks = encodePromptHookInput(input);
  assert.ok(Object.keys(chunks).length > 1);
  const command = buildPromptHookCommand('input="$(cat)"; printf %s "$input" | sha1sum; env | grep -c COHUB_HOOK_INPUT_ || true; exit 2', Object.keys(chunks).length);
  const result = spawnSync("bash", ["-c", command], { env: { PATH: process.env.PATH, ...chunks }, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  const expected = spawnSync("sha1sum", { input, encoding: "utf8" }).stdout;
  assert.equal(result.status, 2);
  assert.equal(result.stdout, `${expected}0\n`);

  const unread = spawnSync("bash", ["-c", buildPromptHookCommand("true", Object.keys(chunks).length)], { env: { PATH: process.env.PATH, ...chunks } });
  assert.equal(unread.status, 0);
});
