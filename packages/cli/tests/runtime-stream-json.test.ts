import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ApprovalDecision, LocalHarness, RuntimeApproval, RuntimeExecutionEvent, RuntimeTurnInput } from "@neta-art/cohub";
import { resolveRuntimeThinkingLevel } from "@cohub/protocol";
import { RuntimeArchiveStore } from "../src/runtime/archive-store.js";
import { RuntimeDiagnostics } from "../src/runtime/diagnostics.js";
import { NativeRuntime } from "../src/runtime/native/daemon.js";
import { executeTurn } from "../src/runtime/native/execution.js";
import { discoverHarnesses, refreshHarnesses } from "../src/runtime/harnesses/index.js";
import { claudeProjectName } from "../src/runtime/harnesses/claude.js";
import { streamContent, streamJsonTranslator } from "../src/runtime/harnesses/stream-json.js";
import { workbuddyProjectName } from "../src/runtime/harnesses/workbuddy.js";
import { runtimeProjectionSource } from "./fixtures/runtime-projection-source.js";
import { archiveStorageFixture } from "./fixtures/runtime-archive-storage.js";

const fixture = fileURLToPath(new URL("./fixtures/runtime-stream-json.mjs", import.meta.url));
const ENV = ["CLAUDE_CONFIG_DIR", "CODEBUDDY_CONFIG_DIR", "PATH", "STREAM_JSON_FIXTURE_HELP"] as const;

async function streamJsonTurns(harness: Extract<LocalHarness, "claude" | "workbuddy">, binary: string) {
  const root = await mkdtemp(join(tmpdir(), `cohub-${harness}-`));
  const previous = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEBUDDY_CONFIG_DIR;
  process.env[harness === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEBUDDY_CONFIG_DIR"] = join(root, "config");
  // The executable is found on PATH under its real name, as with a default install.
  await chmod(fixture, 0o755);
  await mkdir(join(root, "bin"));
  await symlink(fixture, join(root, "bin", binary));
  process.env.PATH = `${join(root, "bin")}:${previous.PATH ?? ""}`;
  const spaceId = randomUUID(), sessionId = randomUUID(), history = randomUUID();
  const source = runtimeProjectionSource();
  source.addTurn(sessionId, history, { userContent: [{ type: "text", text: "historical fact" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "aGlzdG9yaWNhbCBpbWFnZQ==" } }], assistantContent: [{ type: "text", text: "noted" }] });
  const storage = await archiveStorageFixture();
  const errors: string[] = [];
  const runtimes: { native: NativeRuntime; diagnostics: RuntimeDiagnostics }[] = [];
  const runtime = (stateRoot: string) => {
    const diagnostics = new RuntimeDiagnostics({ root: stateRoot, spaceId });
    const log = diagnostics.log.bind(diagnostics);
    diagnostics.log = (level, event, ...rest) => { if (level === "error") errors.push(event); return log(level, event, ...rest); };
    const native = new NativeRuntime({
      spaceId, root, stateRoot, harnesses: [harness], executables: {}, identity: "test", config: null,
      archives: new RuntimeArchiveStore(join(stateRoot, "archives"), storage.transport), projectionSource: source, diagnostics,
    });
    runtimes.push({ native, diagnostics });
    return native;
  };
  const native = runtime(join(root, "state"));
  type TurnOptions = { access?: RuntimeTurnInput["accessMode"]; archive?: RuntimeTurnInput["context"]["archive"]; prompt?: string; session?: string } & Pick<RuntimeTurnInput, "model" | "thinkingLevel" | "approvalMode">;
  const turn = (throughTurnId: string, { access = "full_access", archive, prompt = "continue", session = sessionId, ...model }: TurnOptions = {}): RuntimeTurnInput => {
    const turnId = randomUUID();
    return {
      spaceId, sessionId: session, turnId, userMessageId: turnId, harness, accessMode: access, ...model,
      messages: [{ turnId, userMessageId: turnId, userId: "author", content: [{ type: "text", text: prompt }] }],
      context: { revision: randomUUID(), throughTurnId, messages: [], ...(archive ? { archive } : {}) },
    };
  };
  // Without a mode Claude Code follows local settings; WorkBuddy keeps `acceptEdits`.
  const unset = harness === "claude" ? "null" : "acceptEdits";
  try {
    const events: RuntimeExecutionEvent[] = [];
    const first = turn(history);
    const result = await executeTurn(native.executor, first, (event) => events.push(event), new AbortController().signal, null);
    assert.equal(result.event.resume, "handoff");
    assert.deepEqual(result.event.message.content, [{ type: "text", text: `history retained ${unset}` }]);
    const commit = events.find((event) => event.type === "message.commit");
    assert.deepEqual(commit?.type === "message.commit" && commit.message.content.map((block) => block.type), ["text", "tool_use", "tool_result"]);
    assert(!JSON.stringify(events).includes("sub-agent"), "sub-agent traffic stays native");
    await native.executor.results.record(result.session, first, null, [result.event]);
    await native.executor.results.acknowledge(sessionId, first.turnId);

    const secondInput = turn(first.turnId, { access: "read_only" });
    const second = await executeTurn(native.executor, secondInput, () => {}, new AbortController().signal, null);
    assert.equal(second.event.resume, "native");
    assert.equal(second.session.path, result.session.path);
    assert.deepEqual(second.event.message.content, [{ type: "text", text: "history retained plan tools:Read,Glob,Grep no-mcp" }]);
    await native.executor.archives.flush(new AbortController().signal);

    // A cold Runtime restores the archive beside the original file, which stays untouched.
    const original = await readFile(second.session.path);
    assert(second.event.archive);
    const cold = runtime(join(root, "cold"));
    const restoredInput = turn(secondInput.turnId, { archive: second.event.archive });
    const restored = await executeTurn(cold.executor, restoredInput, () => {}, new AbortController().signal, null);
    assert.equal(restored.event.resume, "restored");
    assert.notEqual(restored.session.path, second.session.path);
    assert.deepEqual(restored.event.message.content, [{ type: "text", text: `history retained ${unset}` }]);
    assert.deepEqual(await readFile(second.session.path), original);
    const ids = new Set((await readFile(restored.session.path, "utf8")).trim().split("\n").map((line) => JSON.parse(line).sessionId));
    assert.deepEqual([...ids], [restored.session.nativeSessionId]);
    assert.deepEqual(errors, [], "a normal exit is not a failure");

    // Text streamed before the CLI died is kept in the durable result.
    await cold.executor.results.record(restored.session, restoredInput, null, [restored.event]);
    await cold.executor.results.acknowledge(sessionId, restoredInput.turnId);
    const crashed = await executeTurn(cold.executor, turn(restoredInput.turnId, { prompt: "crash" }), () => {}, new AbortController().signal, null);
    assert.equal(crashed.event.message.stopReason, "error");
    assert.deepEqual(crashed.event.message.content, [{ type: "text", text: "partial reply" }]);

    // History that projects to nothing starts a new session; the default model passes no --model.
    const empty = randomUUID(), emptyHistory = randomUUID();
    source.addTurn(empty, emptyHistory, { userContent: [{ type: "image", source: { type: "url", url: "https://example.com/a.png" } }], assistantContent: [] });
    const fresh = await executeTurn(cold.executor, turn(emptyHistory, { session: empty, model: "default", thinkingLevel: "ultra" }), () => {}, new AbortController().signal, null);
    assert.equal(fresh.event.resume, "new");
    assert.deepEqual(fresh.event.message.content, [{ type: "text", text: `no history ${unset} effort:ultra` }]);

    // A stop interrupts the CLI and is not reported as an error.
    const stop = new AbortController();
    const stopped = await executeTurn(cold.executor, turn(randomUUID(), { session: randomUUID(), prompt: "wait" }), (event) => { if (event.type === "text.delta") stop.abort(); }, stop.signal, null);
    assert.deepEqual([stopped.event.message.stopReason, stopped.event.message.errorMessage], ["aborted", null]);
    assert.deepEqual(stopped.event.message.content, [{ type: "text", text: "partial reply" }]);

    if (harness !== "claude") return;
    // Claude Code's permission prompts become cards; other tools and read-only Turns are denied without one.
    const cards: RuntimeApproval[] = [];
    const decisions: ApprovalDecision[] = ["accept", "decline"];
    cold.executor.approvals.connect(async (event) => {
      if (event.type !== "approval") return;
      cards.push(event.approval);
      cold.executor.approvals.decide({ sessionId: event.sessionId, turnId: event.turnId, approvalId: event.approval.id, decision: decisions.shift() ?? "decline" });
    });
    const reply = async (prompt: string, options: TurnOptions = {}) => {
      const run = await executeTurn(cold.executor, turn(randomUUID(), { session: randomUUID(), prompt, ...options }), () => {}, new AbortController().signal, null);
      return run.event.message.content;
    };
    assert.deepEqual(await reply("approve:Bash"), [{ type: "text", text: "allow stdio null" }]);
    assert.deepEqual(await reply("approve:Bash"), [{ type: "text", text: "deny stdio null" }]);
    assert.deepEqual(await reply("approve:WebFetch"), [{ type: "text", text: "deny stdio null" }]);
    assert.deepEqual(await reply("approve:Bash", { access: "read_only" }), [{ type: "text", text: "deny null plan" }]);
    assert.deepEqual(cards.map((card) => [card.kind, card.command, card.reason, card.decisions]), Array(2).fill(["command", "make clean", "Clean the build", ["accept", "accept_for_session", "decline"]]));
    assert.deepEqual(await reply("continue", { approvalMode: "full_access" }), [{ type: "text", text: "no history bypassPermissions" }]);
    assert.deepEqual(await reply("continue", { approvalMode: "inherit" }), [{ type: "text", text: "no history null" }]);

    const spawns = join(root, "spawns");
    process.env.STREAM_JSON_FIXTURE_SPAWNS = spawns;
    const warmSession = randomUUID();
    let through: string | null = null;
    const next = async (options: TurnOptions = {}) => {
      const input = turn(through as string, { session: warmSession, ...options });
      const stop = new AbortController();
      const run = await executeTurn(cold.executor, input, (event) => { if (options.prompt === "wait" && event.type === "text.delta") stop.abort(); }, stop.signal, null);
      await cold.executor.results.record(run.session, input, null, [run.event]);
      await cold.executor.results.acknowledge(warmSession, input.turnId);
      through = input.turnId;
      return run;
    };
    const spawned = async () => (await readFile(spawns, "utf8")).trim().split("\n").length;
    assert.equal((await next()).event.resume, "new");
    assert.equal((await next()).event.resume, "native");
    assert.equal(await spawned(), 1, "the second Turn ran in the kept process");
    await next({ model: "opus" });
    assert.equal(await spawned(), 2, "another model starts a process of its own");
    await next({ model: "opus", prompt: "wait" });
    await next({ model: "opus" });
    assert.equal(await spawned(), 3, "a stopped Turn's process is not kept");
    delete process.env.STREAM_JSON_FIXTURE_SPAWNS;
  } finally {
    for (const { native, diagnostics } of runtimes) { await native.close(AbortSignal.timeout(2_000)); await diagnostics.close(); }
    for (const key of ENV) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    await rm(root, { recursive: true, force: true });
    await storage.close();
  }
}

test("Claude Code Turns carry Cohub history, attach tool results and resume natively", () => streamJsonTurns("claude", "claude"));
test("WorkBuddy Turns run codebuddy, carry Cohub history and resume natively", () => streamJsonTurns("workbuddy", "codebuddy"));

test("discovery checks the CLI, lists models with a default and skips unusable harnesses when asked", async () => {
  const previous = process.env.STREAM_JSON_FIXTURE_HELP;
  const previousBaseUrl = process.env.ANTHROPIC_BASE_URL;
  try {
    const missing = join(tmpdir(), randomUUID());
    const skipped: string[] = [];
    const catalog = await discoverHarnesses(["claude", "workbuddy"], { claude: missing, workbuddy: fixture }, tmpdir(), (harness) => skipped.push(harness));
    assert.deepEqual([catalog.harnesses, catalog.models.map((model) => model.id), skipped], [["workbuddy"], ["default", "fixture-a", "fixture-b"], ["claude"]]);
    assert.deepEqual([catalog.models[0]?.isDefault, catalog.models[0]?.reasoning, catalog.models[0]?.thinkingLevelMap?.off, catalog.models[0]?.thinkingLevelMap?.max], [true, true, null, "max"]);
    await assert.rejects(discoverHarnesses(["claude", "workbuddy"], { claude: missing, workbuddy: fixture }, tmpdir()));
    process.env.ANTHROPIC_BASE_URL = "https://gateway.example.com/v1";
    const claude = await discoverHarnesses(["claude"], { claude: fixture }, tmpdir());
    delete process.env.ANTHROPIC_BASE_URL;
    assert.deepEqual(claude.models.map((model) => [model.id, model.provider, model.isDefault ?? false, model.thinkingLevelMap?.high]), [["default", "gateway.example.com", true, "high"], ["opus", "gateway.example.com", false, "high"], ["gw-model", "gateway.example.com", false, undefined]]);
    // A level the CLI lists for a model is offered beyond the profile's fallback levels; a model without effort runs `off`.
    assert.equal(claude.models[0]?.thinkingLevelMap?.ultra, "ultra");
    assert.equal(resolveRuntimeThinkingLevel(claude.models[2], "ultra"), "off");
    process.env.STREAM_JSON_FIXTURE_HELP = "no-initialize";
    // A refresh keeps the discovered catalog rather than falling back to the aliases.
    const failures: string[] = [];
    assert.deepEqual(await refreshHarnesses(claude, { claude: fixture }, tmpdir(), (harness) => failures.push(harness)), claude);
    assert.deepEqual(failures, ["claude"]);
    const aliases = await discoverHarnesses(["claude"], { claude: fixture }, tmpdir());
    assert.deepEqual(aliases.models.map((model) => [model.id, model.provider, model.isDefault ?? false, model.thinkingLevelMap?.minimal]), [["default", "anthropic", true, null], ["opus", "anthropic", false, null], ["sonnet", "anthropic", false, null], ["haiku", "anthropic", false, undefined]]);
    assert.deepEqual([claude.approvalModes, catalog.approvalModes], [{ claude: ["inherit", "full_access", "read_only"] }, undefined]);
    process.env.STREAM_JSON_FIXTURE_HELP = "no-prompt-tool";
    assert.equal((await refreshHarnesses(claude, { claude: fixture }, tmpdir(), () => {})).approvalModes, undefined);
    process.env.STREAM_JSON_FIXTURE_HELP = "legacy";
    await assert.rejects(discoverHarnesses(["claude"], { claude: fixture }, tmpdir()), /missing --tools/);
    process.env.STREAM_JSON_FIXTURE_HELP = "no-models";
    await assert.rejects(discoverHarnesses(["workbuddy"], { workbuddy: fixture }, tmpdir()), /lists no models/);
  } finally {
    if (previous === undefined) delete process.env.STREAM_JSON_FIXTURE_HELP; else process.env.STREAM_JSON_FIXTURE_HELP = previous;
    if (previousBaseUrl === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = previousBaseUrl;
  }
});

test("Claude Code attributes token counts to calls and charges the turn once", async () => {
  // Usage-bearing events from the Claude Code 2.1.281 edit capture in dartdavros/skaro.
  const trace = await readFile(new URL("./fixtures/claude-call-usage.jsonl", import.meta.url), "utf8");
  const usages = [];
  const translator = streamJsonTranslator((event) => {
    if (event.type === "message.commit") usages.push(event.message.usage);
  }, { provider: "anthropic", model: null });
  for (const line of trace.trim().split("\n")) translator.push(JSON.parse(line));
  usages.push(translator.result()?.usage);
  assert.deepEqual(usages, [
    { input: 2, cacheRead: 23421, cacheWrite: 6918, output: 93, totalTokens: 30434 },
    { input: 2, cacheRead: 30339, cacheWrite: 2129, output: 293, totalTokens: 32763 },
    { input: 2, cacheRead: 32468, cacheWrite: 519, output: 133, totalTokens: 33122, contextTokens: 32989, cost: { total: 0.1041776 } },
  ]);
});

const signature = (kind: string) => {
  const field = (number: number, bytes: number[]) => [(number << 3) | 2, bytes.length, ...bytes];
  const block = [0x08, 0x14, 0x18, 0x02, ...field(8, [...Buffer.from(kind)])];
  return Buffer.from([0x08, 0x04, ...field(2, [...field(1, block), 0x12, 0x01, 0x00]), 0x1a, 0x02, 0x01, 0x02]).toString("base64");
};

test("Claude narration reads as text; other thinking stays reasoning", () => {
  const narration = signature("narration");
  assert.deepEqual(streamContent([
    { type: "thinking", thinking: "Tests are still running.", signature: narration },
    { type: "thinking", thinking: "Let me check.", signature: signature("thinking") },
    { type: "thinking", thinking: "Legacy", signature: "not base64!" },
  ]).map((block) => block.type), ["text", "thinking", "thinking"]);
});

test("project directories match the names Claude Code and CodeBuddy give long paths", () => {
  // Expected names were produced by claude 2.1.303 and codebuddy 2.169.0 in this directory.
  const long = `/tmp/agents/long/${"a".repeat(120)}/${"b".repeat(120)}`;
  assert.equal(claudeProjectName(long), `${long.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 200)}-nrp22e`);
  assert.equal(workbuddyProjectName(long), `${long.slice(1).replaceAll("/", "-").slice(0, 180)}-279wfg`);
  assert.equal(claudeProjectName("/tmp/a.b"), "-tmp-a-b");
});
