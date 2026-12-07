import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm, mkdir, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { codexRolloutBytes, readNativeTranscript, readNativeTranscriptHeader, ensurePlainCodexRollout } from "../../src/runtime/native/transcript.js";
import { readClaudeTranscript } from "../../src/runtime/harnesses/claude-transcript.js";
import { readWorkbuddyTranscript } from "../../src/runtime/harnesses/workbuddy-transcript.js";
import { nativeIngestTurnSchema } from "@neta-art/cohub";

const at = "2026-09-21T00:00:00.000Z";
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
/** Paginated rollouts stamp every record with a file-wide continuous ordinal. */
const writeRollout = async (path: string, header: Record<string, unknown>, ...groups: Array<Array<Record<string, unknown>>>) => {
  const rows = [header, ...groups.flat()].map((row, ordinal) => ({ timestamp: at, ...row, ordinal }));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, rows.map(line).join(""));
};
function piHeader(id: string, cwd: string) { return line({ type: "session", version: 3, id, cwd, timestamp: at }); }
function piMessage(id: string, parentId: string | null, role: string, content: unknown, extra: Record<string, unknown> = {}) {
  return line({ type: "message", id, parentId, timestamp: at, message: { role, content, timestamp: Date.parse(at), ...extra } });
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cohub-native-sync-"));
  const nativeSessionId = randomUUID();
  const path = join(root, "session.jsonl");
  return { root, path, nativeSessionId, header: piHeader(nativeSessionId, root), cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("Pi captures complete user Turns, preserves tools/thinking, and excludes partial trailing records", async () => {
  const f = await fixture();
  try {
    const raw = f.header + piMessage("u1", null, "user", "你好")
      + piMessage("a1", "u1", "assistant", [{ type: "thinking", thinking: "reason" }, { type: "toolCall", id: "call", name: "bash", arguments: { command: "echo ok" } }], { stopReason: "toolUse" })
      + piMessage("r1", "a1", "toolResult", [{ type: "text", text: "ok" }], { toolCallId: "call" })
      + piMessage("done", "r1", "assistant", [{ type: "text", text: "done" }], { stopReason: "stop" });
    await writeFile(f.path, `${raw}{"partial":`);
    const running = await readNativeTranscript(f.path, "pi");
    assert.equal(running.turns[0]?.result, null);
    const settled = await readNativeTranscript(f.path, "pi", { settled: true });
    assert.equal(settled.turns.length, 1);
    assert.equal(settled.turns[0]?.endBytes, Buffer.byteLength(raw));
    assert.equal(settled.turns[0]?.result?.messages.length, 2);
    assert.deepEqual(settled.turns[0]?.result?.messages[0]?.content.map((block) => block.type), ["thinking", "tool_use", "tool_result"]);
    assert.equal(settled.turns[0]?.result?.status, "completed");
  } finally { await f.cleanup(); }
});

test("Pi drops aborted tool residue and attaches results to the message carrying their call", async () => {
  const f = await fixture();
  try {
    await writeFile(f.path, f.header + piMessage("u1", null, "user", "q")
      + piMessage("a1", "u1", "assistant", [
        { type: "toolCall", id: "call", name: "bash", arguments: {} },
        { type: "toolCall", id: "nameless", name: "", arguments: {} },
        { type: "toolCall", id: "", name: "", arguments: {} },
      ], { stopReason: "toolUse" })
      + piMessage("a2", "a1", "assistant", [{ type: "text", text: "later" }], { stopReason: "aborted" })
      + piMessage("r1", "a2", "toolResult", "ok", { toolCallId: "call" })
      + piMessage("r2", "r1", "toolResult", "orphan", { toolCallId: "nameless" }));
    const turn = (await readNativeTranscript(f.path, "pi", { settled: true })).turns[0];
    assert.deepEqual(turn?.result?.messages.map((message) => message.content.map((block) => block.type)), [["tool_use", "tool_result"], ["text"]]);
    assert.ok(nativeIngestTurnSchema.safeParse({ turnId: randomUUID(), parentTurnId: null, userContent: turn?.userContent, startedAt: turn?.startedAt, result: turn?.result }).success);
  } finally { await f.cleanup(); }
});

test("Codex drops aborted tool residue and outputs that pair with no call in their Turn", async () => {
  const f = await fixture();
  try {
    const call = (call_id: string, name = "exec_command") => ({ type: "response_item", payload: { type: "function_call", name, call_id, arguments: "{}" } });
    const output = (call_id: string) => ({ type: "response_item", payload: { type: "function_call_output", call_id, output: "ok" } });
    const rows = [
      { type: "session_meta", payload: { id: f.nativeSessionId, cwd: f.root } },
      { type: "event_msg", payload: { type: "turn_started", turn_id: "t1" } },
      call("call"), output("call"), call("nameless", ""), output("nameless"), call("", ""), call("late"),
      { type: "event_msg", payload: { type: "turn_aborted", turn_id: "t1" } },
      output("late"),
      { type: "event_msg", payload: { type: "turn_started", turn_id: "t2" } },
      output("late"),
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] } },
      { type: "event_msg", payload: { type: "turn_complete", turn_id: "t2" } },
    ];
    await writeFile(f.path, rows.map((row) => line({ timestamp: at, ...row })).join(""));
    const turns = (await readNativeTranscript(f.path, "codex")).turns;
    assert.deepEqual(turns.map((turn) => turn.result?.messages.flatMap((message) => message.content.map((block) => block.type))), [["tool_use", "tool_result", "tool_use"], ["text"]]);
  } finally { await f.cleanup(); }
});

test("large UTF-8 native records keep exact byte boundaries and hashes across read chunks", async () => {
  const f = await fixture();
  try {
    const text = "原始内容".repeat(40_000);
    const raw = f.header + piMessage("u1", null, "user", text) + piMessage("a1", "u1", "assistant", [{ type: "text", text: "done" }], { stopReason: "stop" });
    await writeFile(f.path, raw);
    const turn = (await readNativeTranscript(f.path, "pi", { settled: true })).turns[0];
    assert.deepEqual(turn?.userContent, [{ type: "text", text }]);
    assert.equal(turn?.endBytes, Buffer.byteLength(raw));
    assert.equal(turn?.sha256, createHash("sha256").update(raw).digest("hex"));
  } finally { await f.cleanup(); }
});

test("Codex uses native Turn boundaries, not Stop-hook timing; usage and tool pairing survive", async () => {
  const f = await fixture();
  try {
    const rows = [
      { type: "session_meta", payload: { id: f.nativeSessionId, cwd: f.root, history_mode: "paginated" } },
      { type: "event_msg", payload: { type: "turn_started", turn_id: "native-turn" } },
      { type: "turn_context", payload: { model: "codex-model", effort: "xhigh" } },
      { type: "event_msg", payload: { type: "user_message", message: "question" } },
      { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "question" }] } },
      { type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "tool", arguments: '{"cmd":"pwd"}' } },
      { type: "response_item", payload: { type: "function_call_output", call_id: "tool", output: "/project" } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "answer" }] } },
      { type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { total_tokens: 7 }, model_context_window: 100 } } },
      { type: "token_usage_record", payload: { turn_id: "native-turn", turn_token_usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 5, total_tokens: 15 } } },
    ].map((row) => ({ timestamp: at, ...row }));
    await writeFile(f.path, rows.map(line).join(""));
    assert.equal((await readNativeTranscript(f.path, "codex", { settled: true })).turns[0]?.result, null);
    rows.push({ timestamp: at, type: "event_msg", payload: { type: "turn_complete", turn_id: "native-turn" } } as typeof rows[number]);
    await writeFile(f.path, rows.map(line).join(""));
    const turn = (await readNativeTranscript(f.path, "codex")).turns[0];
    assert.equal(turn?.result?.status, "completed");
    assert.deepEqual(turn?.result?.messages[0]?.content.map((block) => block.type), ["tool_use", "tool_result"]);
    assert.equal(turn?.result?.thinkingLevel, "xhigh");
    assert.equal(turn?.result?.messages.at(-1)?.usage?.contextTokens, 7);
    assert.equal(turn?.result?.messages.at(-1)?.usage?.contextWindow, 100);
    assert.equal(turn?.result?.messages.at(-1)?.usage?.input, 7);
    assert.equal(turn?.result?.messages.at(-1)?.usage?.cacheRead, 3);
  } finally { await f.cleanup(); }
});

test("Codex terminal errors remain failed, rather than becoming successful completions", async () => {
  const f = await fixture();
  try {
    const rows = [
      { type: "session_meta", payload: { id: f.nativeSessionId, cwd: f.root } },
      { type: "event_msg", payload: { type: "turn_started", turn_id: "failed" } },
      { type: "event_msg", payload: { type: "user_message", message: "request" } },
      { type: "event_msg", payload: { type: "turn_complete", turn_id: "failed", error: { message: "provider unavailable" } } },
    ];
    await writeFile(f.path, rows.map((row) => line({ timestamp: at, ...row })).join(""));
    const result = (await readNativeTranscript(f.path, "codex")).turns[0]?.result;
    assert.equal(result?.status, "failed");
    assert.equal(result?.messages.at(-1)?.errorMessage, "provider unavailable");
  } finally { await f.cleanup(); }
});

test("Codex lineage stitches a rollout chain with exact history bases", async () => {
  const f = await fixture();
  const previousHome = process.env.CODEX_HOME;
  const home = join(f.root, "codex-home");
  process.env.CODEX_HOME = home;
  try {
    // Ancestor rollout under sessions/YYYY/MM/DD with two settled Turns.
    const ancestorDir = join(home, "sessions", "2026", "09", "21");
    await mkdir(ancestorDir, { recursive: true });
    const ancestorId = randomUUID();
    const ancestorPath = join(ancestorDir, `rollout-2026-09-21T00-00-00-${ancestorId}.jsonl`);
    const ancestorTurn = (n: number) => [
      { type: "event_msg", payload: { type: "turn_started", turn_id: `a${n}` } },
      { type: "event_msg", payload: { type: "user_message", message: `q${n}` } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: `a${n}` }] } },
      { type: "event_msg", payload: { type: "turn_complete", turn_id: `a${n}` } },
    ];
    await writeRollout(ancestorPath, { type: "session_meta", payload: { id: ancestorId, cwd: f.root, history_mode: "paginated" } }, ancestorTurn(1), ancestorTurn(2));
    const endByteOffset = (await stat(ancestorPath)).size;
    // Leaf rollout references the ancestor prefix through history_base.
    const leafDir = join(home, "sessions", "2026", "09", "22");
    await mkdir(leafDir, { recursive: true });
    const leafThread = randomUUID();
    const leafPath = join(leafDir, `rollout-2026-09-22T00-00-00-${leafThread}.jsonl`);
    await writeRollout(leafPath, { type: "session_meta", payload: { id: leafThread, cwd: f.root, history_mode: "paginated", history_base: { thread_id: ancestorId, end_ordinal_exclusive: 9, end_byte_offset: endByteOffset } } },
      [{ type: "event_msg", payload: { type: "turn_started", turn_id: "l1" } },
       { type: "event_msg", payload: { type: "user_message", message: "leaf question" } },
       { type: "event_msg", payload: { type: "turn_complete", turn_id: "l1", last_agent_message: "leaf answer" } }]);

    const transcript = await readNativeTranscript(leafPath, "codex");
    assert.equal(transcript.nativeSessionId, leafThread);
    assert.equal(transcript.turns.length, 3);
    assert.deepEqual(transcript.turns.map((turn) => turn.key), ["a1", "a2", "l1"]);
    assert.deepEqual(transcript.turns.map((turn) => turn.parentKey), [null, "a1", "a2"]);
    assert.equal(transcript.turns[0]?.path, ancestorPath);
    assert.equal(transcript.turns[2]?.path, leafPath);
    assert.equal(transcript.turns[2]?.sequence, 2);
    assert.deepEqual(transcript.lineagePaths, [ancestorPath, leafPath]);

    // Incomplete ancestor prefix: the referenced boundary must sit at a settled Turn end.
    const midTurn = Buffer.byteLength(
      [ { type: "session_meta", payload: { id: ancestorId, cwd: f.root, history_mode: "paginated" } }, ...ancestorTurn(1), ancestorTurn(2)[0], ancestorTurn(2)[1] ]
        .map((row, ordinal) => ({ timestamp: at, ...row, ordinal })).map(line).join(""),
    );
    const brokenPath = join(leafDir, `rollout-2026-09-22T01-00-00-${randomUUID()}.jsonl`);
    // The cut lands mid-Turn (after a2's user message, ordinal 5): the settled-Turn check fires
    // first via the ordinal bound, since 5 != any whole-Turn edge; both errors are acceptable.
    await writeFile(brokenPath, line({ type: "session_meta", payload: { id: randomUUID(), cwd: f.root, history_mode: "paginated", history_base: { thread_id: ancestorId, end_ordinal_exclusive: 6, end_byte_offset: midTurn } } }));
    await assert.rejects(readNativeTranscript(brokenPath, "codex"), /not at a completed Turn|ordinal bound/);

  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await f.cleanup();
  }
});

test("Codex lineage rejects an ordinal bound that does not match the ancestor prefix", async () => {
  const f = await fixture();
  const previousHome = process.env.CODEX_HOME;
  const home = join(f.root, "codex-home");
  process.env.CODEX_HOME = home;
  try {
    const dir = join(home, "sessions", "2026", "09", "21");
    await mkdir(dir, { recursive: true });
    const ancestorId = randomUUID();
    const ancestorPath = join(dir, `rollout-2026-09-21T00-00-00-${ancestorId}.jsonl`);
    // A paginated ancestor stamps every record with its ordinal.
    const rows = [{ timestamp: at, type: "session_meta", payload: { id: ancestorId, cwd: f.root, history_mode: "paginated" }, ordinal: 0 }];
    const addTurn = (key: string) => {
      for (const payload of [
        { type: "turn_started", turn_id: key },
        { type: "user_message", message: `q ${key}` },
        { type: "turn_complete", turn_id: key, last_agent_message: `a ${key}` },
      ]) rows.push({ timestamp: at, type: "event_msg", payload, ordinal: rows.length });
    };
    addTurn("a1");
    await writeFile(ancestorPath, rows.map(line).join(""));
    const endBytes = (await stat(ancestorPath)).size;
    const leafDir = join(home, "sessions", "2026", "09", "22");
    await mkdir(leafDir, { recursive: true });
    const leaf = (n: number) => join(leafDir, `rollout-2026-09-22T0${n}-00-00-${randomUUID()}.jsonl`);
    const goodLeaf = leaf(1), badLeaf = leaf(2);
    // Correct bound: the last ordinal is 3, so end_ordinal_exclusive is 4.
    await writeFile(goodLeaf, line({ type: "session_meta", payload: { id: randomUUID(), cwd: f.root, history_mode: "paginated", history_base: { thread_id: ancestorId, end_ordinal_exclusive: 4, end_byte_offset: endBytes } }, ordinal: 0 }));
    const transcript = await readNativeTranscript(goodLeaf, "codex");
    assert.equal(transcript.turns.length, 1);
    // A wrong ordinal must be rejected even when the byte bound is valid.
    await writeFile(badLeaf, line({ type: "session_meta", payload: { id: randomUUID(), cwd: f.root, history_mode: "paginated", history_base: { thread_id: ancestorId, end_ordinal_exclusive: 999, end_byte_offset: endBytes } }, ordinal: 0 }));
    await assert.rejects(readNativeTranscript(badLeaf, "codex"), /ordinal bound/);
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await f.cleanup();
  }
});

test("a missing .zst rollout fails immediately instead of hanging", async () => {
  const f = await fixture();
  const previousHome = process.env.CODEX_HOME;
  const home = join(f.root, "codex-home");
  process.env.CODEX_HOME = home;
  try {
    const dir = join(home, "sessions", "2026", "09", "21");
    await mkdir(dir, { recursive: true });
    const missingPath = join(dir, `rollout-2026-09-21T00-00-00-${randomUUID()}.jsonl.zst`);
    // Only the header read is needed to trigger the source open; it must surface ENOENT.
    await assert.rejects(readNativeTranscriptHeader(missingPath, "codex"), /ENOENT/);
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await f.cleanup();
  }
});

test("compressed rollout reads stop at a header or prefix without crashing", async () => {
  const { zstdCompressSync } = await import("node:zlib");
  const f = await fixture();
  try {
    const path = join(f.root, "session.jsonl.zst");
    const header = line({ type: "session_meta", payload: { id: "thread", cwd: f.root } });
    const raw = Buffer.from(`${header}${line({ type: "tail", payload: "x".repeat(1024 * 1024) })}`);
    await writeFile(path, zstdCompressSync(raw));
    const read = async (end: number | null) => {
      const chunks: Buffer[] = [];
      for await (const chunk of codexRolloutBytes(path, end)) chunks.push(chunk);
      return Buffer.concat(chunks);
    };
    assert.deepEqual(await readNativeTranscriptHeader(path, "codex"), { nativeSessionId: "thread", cwd: f.root });
    assert.deepEqual(await read(Buffer.byteLength(header)), Buffer.from(header));
    assert.deepEqual(await read(raw.length), raw);
    assert.deepEqual(await read(null), raw);
    await writeFile(path, "not a zstd frame");
    await assert.rejects(read(null), { code: "ZSTD_error_prefix_unknown" });
    // A late decoder error would surface here as an uncaught exception.
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally { await f.cleanup(); }
});

test("decompressing an oversized rollout stops at the local limit", async () => {
  const { zstdCompressSync } = await import("node:zlib");
  const f = await fixture();
  try {
    const compressed = join(f.root, "huge.jsonl.zst");
    await writeFile(compressed, zstdCompressSync(Buffer.alloc(64 * 1024, 97)));
    const cache = join(f.root, "cache");
    await assert.rejects(ensurePlainCodexRollout(compressed, cache, undefined, 1024), /local limit/);
    assert.deepEqual(await readdir(cache), [], "the failed temporary file is cleaned up");
    // The default bound passes and the plain file is cached once.
    const plain = await ensurePlainCodexRollout(compressed, cache);
    assert.equal((await stat(plain)).size, 64 * 1024);
  } finally { await f.cleanup(); }
});

test("a Codex header larger than one read chunk still parses exactly at its newline", async () => {
  const f = await fixture();
  const previousHome = process.env.CODEX_HOME;
  const home = join(f.root, "codex-home");
  process.env.CODEX_HOME = home;
  try {
    const dir = join(home, "sessions", "2026", "09", "21");
    await mkdir(dir, { recursive: true });
    const threadId = randomUUID();
    const path = join(dir, `rollout-2026-09-21T00-00-00-${threadId}.jsonl`);
    // base_instructions can be hundreds of KiB; the header spans many 64 KiB read chunks.
    const header = { type: "session_meta", payload: { id: threadId, cwd: f.root, history_mode: "paginated", base_instructions: "x".repeat(200 * 1024) } };
    await writeFile(path, `${JSON.stringify(header)}\n${[
      { timestamp: at, type: "event_msg", payload: { type: "turn_started", turn_id: "t1" } },
      { timestamp: at, type: "event_msg", payload: { type: "user_message", message: "q" } },
      { timestamp: at, type: "event_msg", payload: { type: "turn_complete", turn_id: "t1", last_agent_message: "a" } },
    ].map(line).join("")}`);
    const transcript = await readNativeTranscript(path, "codex");
    assert.equal(transcript.nativeSessionId, threadId);
    assert.equal(transcript.turns.length, 1);
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await f.cleanup();
  }
});

test("a lineage crossing projects is rejected instead of importing foreign history", async () => {
  const f = await fixture();
  const previousHome = process.env.CODEX_HOME;
  const home = join(f.root, "codex-home");
  process.env.CODEX_HOME = home;
  const other = await mkdtemp(join(tmpdir(), "other-project-"));
  try {
    const day = (n: number) => join(home, "sessions", "2026", "09", `0${n}`);
    const rollout = (n: number, id: string) => join(day(n), `rollout-2026-09-0${n}T00-00-00-${id}.jsonl`);
    const turn = (key: string) => [
      { type: "event_msg", payload: { type: "turn_started", turn_id: key } },
      { type: "event_msg", payload: { type: "user_message", message: `q ${key}` } },
      { type: "event_msg", payload: { type: "turn_complete", turn_id: key, last_agent_message: `a ${key}` } },
    ];
    const threadId = randomUUID();
    const ancestorPath = rollout(1, threadId);
    await writeRollout(ancestorPath, { type: "session_meta", payload: { id: threadId, cwd: other, history_mode: "paginated" } }, turn("x1"));
    const ancestorEnd = (await stat(ancestorPath)).size;
    const leafPath = rollout(2, `${threadId}_${randomUUID()}`);
    await writeRollout(leafPath, { type: "session_meta", payload: { id: threadId, cwd: f.root, history_mode: "paginated", history_base: { thread_id: threadId, end_ordinal_exclusive: 4, end_byte_offset: ancestorEnd } } }, turn("l1"));

    await assert.rejects(readNativeTranscript(leafPath, "codex"), /crosses projects/);
  } finally {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
    await rm(other, { recursive: true, force: true });
    await f.cleanup();
  }
});

test("Claude Code Turns follow the live branch across a compaction, merge block records and answer local commands", async () => {
  const f = await fixture();
  try {
    const record = (value: Record<string, unknown>) => line({ isSidechain: false, cwd: f.root, sessionId: f.nativeSessionId, timestamp: at, ...value });
    const user = (uuid: string, parentUuid: string | null, content: unknown, extra: Record<string, unknown> = {}) => record({ type: "user", uuid, parentUuid, promptId: `p-${uuid}`, message: { role: "user", content }, ...extra });
    const assistant = (uuid: string, parentUuid: string, id: string, block: Record<string, unknown>, stop: string) => record({ type: "assistant", uuid, parentUuid, message: { id, model: "claude-test", content: [block], stop_reason: stop, usage: { input_tokens: 2, output_tokens: 1 } } });
    await writeFile(f.path, [
      user("u1", null, "first"), assistant("a1", "u1", "m1", { type: "text", text: "one" }, "end_turn"),
      // Rewound: this reply is off the live branch.
      user("u2", "a1", "abandoned"),
      user("c1", "a1", "<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args></command-args>"),
      user("c2", "c1", "<local-command-stdout>Set model</local-command-stdout>"),
      record({ type: "system", subtype: "compact_boundary", uuid: "b1", parentUuid: null, logicalParentUuid: "c2" }),
      user("s1", "b1", "summary", { isCompactSummary: true }),
      user("u3", "s1", [{ type: "text", text: "run it" }]),
      assistant("a3", "u3", "m3", { type: "thinking", thinking: "plan" }, "tool_use"),
      assistant("a4", "a3", "m3", { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }, "tool_use"),
      record({ type: "user", uuid: "r1", parentUuid: "a4", promptId: "p-u3", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }),
      record({ type: "user", uuid: "i1", parentUuid: "r1", promptId: "p-u3", message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] } }),
      user("u4", "i1", "again"), assistant("a5", "u4", "m5", { type: "text", text: "API Error: 400" }, "stop_sequence"),
    ].join("").replace('"uuid":"a5"', '"isApiErrorMessage":true,"uuid":"a5"'));
    const transcript = await readClaudeTranscript(f.path, f.nativeSessionId);
    assert.deepEqual(transcript.turns.map((turn) => [turn.key, turn.parentKey, turn.result?.status, turn.ended ?? false]), [["u1", null, "completed", false], ["c1", "u1", "completed", false], ["u3", "c1", "interrupted", true], ["u4", "u3", "failed", false]]);
    const [, command, run, failed] = transcript.turns;
    assert.deepEqual([command?.userContent, command?.messages.map((message) => message.content)], [[{ type: "text", text: "/model" }], [[{ type: "text", text: "Set model" }]]]);
    assert.deepEqual(run?.messages.map((message) => message.content.map((block) => block.type)), [["thinking", "tool_use", "tool_result"]]);
    assert.equal(failed?.messages[0]?.errorMessage, "API Error: 400");
    assert.equal(transcript.turns[0]?.cloudTurnId, "u1", "the prompt id is the marker Cohub sets");
  } finally { await f.cleanup(); }
});

test("CodeBuddy Turns group each model step, pair tool output and record an interruption", async () => {
  const f = await fixture();
  try {
    const item = (value: Record<string, unknown>) => line({ timestamp: 1, sessionId: f.nativeSessionId, cwd: f.root, ...value });
    await writeFile(f.path, [
      line({ type: "session-meta", id: "meta", sessionId: f.nativeSessionId }),
      item({ id: "u1", type: "message", role: "user", content: [{ type: "input_text", text: "run" }] }),
      item({ id: "r1", parentId: "u1", type: "reasoning", rawContent: [{ type: "reasoning_text", text: "plan" }], providerData: { messageId: "s1", model: "hy" } }),
      item({ id: "f1", parentId: "r1", type: "function_call", callId: "c1", name: "Bash", arguments: "{\"command\":\"ls\"}", providerData: { messageId: "s1" } }),
      item({ id: "o1", parentId: "f1", type: "function_call_result", callId: "c1", output: { type: "text", text: "ok" }, providerData: { messageId: "s1" } }),
      item({ id: "a1", parentId: "o1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "done" }], providerData: { messageId: "s2" }, message: { usage: { input_tokens: 3, output_tokens: 1 } } }),
      line({ id: "m1", type: "turn-metrics", durationMs: 1 }),
      item({ id: "u2", parentId: "a1", type: "message", role: "user", content: [{ type: "input_text", text: "wait" }] }),
      item({ id: "a2", parentId: "u2", type: "message", role: "assistant", status: "incomplete", content: [{ type: "output_text", text: "Interrupted by user" }], providerData: { error: { message: "Interrupted by user" } } }),
    ].join(""));
    const transcript = await readWorkbuddyTranscript(f.path, f.nativeSessionId);
    assert.deepEqual(transcript.turns.map((turn) => [turn.key, turn.result?.status, turn.ended ?? false]), [["u1", "completed", false], ["u2", "interrupted", true]]);
    assert.deepEqual(transcript.turns[0]?.messages.map((message) => [message.content.map((block) => block.type), message.stopReason, message.usage?.totalTokens]), [[["thinking", "tool_use", "tool_result"], "tool_use", undefined], [["text"], "stop", 4]]);
  } finally { await f.cleanup(); }
});
