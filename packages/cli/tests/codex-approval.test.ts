import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuntimeTurnInput } from "@neta-art/cohub";
import { codexApprovalMode, resolveCodexApproval } from "../src/runtime/harnesses/codex-approval.js";
import type { CodexChannel } from "../src/runtime/native/codex-link.js";
import { userAgentVersion } from "../src/runtime/native/codex-link.js";

const input = (patch: Partial<RuntimeTurnInput>) => ({ accessMode: "full_access", ...patch }) as RuntimeTurnInput;
const current = userAgentVersion("cohub-runtime/0.166.0 (Mac OS 15.0; arm64) iTerm (cohub-runtime; 1)");
const old = userAgentVersion("cohub-runtime/0.156.1");

test("Codex approval mode follows the platform limit and degrades on old servers", () => {
  assert.deepEqual(current, [0, 166, 0]);
  assert.equal(codexApprovalMode(input({}), current), null);
  assert.equal(codexApprovalMode(input({ approvalMode: "full_access" }), current), "full_access");
  assert.equal(codexApprovalMode(input({ accessMode: "read_only" }), current), "read_only");
  assert.throws(() => codexApprovalMode(input({ accessMode: "read_only", approvalMode: "full_access" }), current), /conflicts/);
  assert.equal(codexApprovalMode(input({ accessMode: "read_only" }), old), null);
  assert.throws(() => codexApprovalMode(input({ approvalMode: "read_only" }), old), /0\.162\.1/);
});

test("modes map to Codex's own settings; inherit restores the machine's on an existing thread", async () => {
  const requests: Array<[string, unknown]> = [];
  const local = { approvalPolicy: "on-request", approvalsReviewer: "user", sandbox: { type: "workspaceWrite", writableRoots: [] }, activePermissionProfile: { id: ":workspace" } };
  let probe: Record<string, unknown> = local;
  const codex = { request: async (method: string, params: unknown) => {
    requests.push([method, params]);
    return method === "thread/start" ? { thread: { id: "probe" }, ...probe } : {};
  } } as unknown as CodexChannel;

  assert.deepEqual(await resolveCodexApproval("read_only", codex, "/", true), {
    thread: { sandbox: "read-only", approvalPolicy: "on-request", approvalsReviewer: "user" },
    turn: { sandboxPolicy: { type: "readOnly", networkAccess: false }, approvalPolicy: "on-request", approvalsReviewer: "user" },
  });
  assert.deepEqual((await resolveCodexApproval("full_access", codex, "/", true)).turn, { sandboxPolicy: { type: "dangerFullAccess" }, approvalPolicy: "never", approvalsReviewer: "user" });
  assert.equal((await resolveCodexApproval("auto", codex, "/", true)).turn.approvalsReviewer, "auto_review");
  assert.deepEqual(await resolveCodexApproval("inherit", codex, "/", false), { thread: {}, turn: {} });
  assert.equal(requests.length, 0, "only inherit on an existing thread asks Codex");

  assert.deepEqual(await resolveCodexApproval("inherit", codex, "/", true), { thread: {}, turn: { approvalPolicy: "on-request", approvalsReviewer: "user", sandboxPolicy: local.sandbox } });
  assert.deepEqual(requests.map(([method]) => method), ["thread/start", "thread/unsubscribe"]);
  probe = { ...local, activePermissionProfile: { id: "company" } };
  assert.equal((await resolveCodexApproval("inherit", codex, "/", true)).turn.permissions, "company");
  probe = { thread: { id: "probe" } };
  await assert.rejects(resolveCodexApproval("inherit", codex, "/", true), /local approval settings/);
});

test("Codex approval requests become cards that can always be declined", async () => {
  const { codexApprovalRequest, codexDecision } = await import("../src/runtime/harnesses/codex-approval.js");
  assert.deepEqual(codexApprovalRequest("item/commandExecution/requestApproval", { command: "touch x", cwd: "/p", reason: "write", availableDecisions: ["accept", { acceptWithExecpolicyAmendment: {} }, "cancel"] }, undefined), {
    kind: "command", decisions: ["accept", "decline"], command: "touch x", cwd: "/p", reason: "write",
  });
  assert.deepEqual(codexApprovalRequest("item/fileChange/requestApproval", {}, ["a.ts"]), { kind: "file_change", decisions: ["accept", "accept_for_session", "decline"], paths: ["a.ts"] });
  assert.equal(codexApprovalRequest("item/permissions/requestApproval", {}, undefined), null);
  assert.deepEqual(codexDecision("accept_for_session"), { decision: "acceptForSession" });
});

test("the approval broker waits for a decision and declines otherwise", async () => {
  const { ApprovalBroker } = await import("../src/runtime/native/approvals.js");
  const events: Array<{ type: string; approval?: { id: string } }> = [];
  const broker = new ApprovalBroker(50);
  const request = { kind: "command" as const, decisions: ["accept" as const, "decline" as const] };
  assert.equal(await broker.request("s", "t", request, new AbortController().signal), "decline", "no relay, no card");
  broker.connect(async (event) => { events.push(event as never); return { accepted: true }; });
  const pending = broker.request("s", "t", request, new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  const id = events[0]?.approval?.id as string;
  broker.decide({ sessionId: "other", turnId: "t", approvalId: id, decision: "accept" });
  broker.decide({ sessionId: "s", turnId: "t", approvalId: id, decision: "accept" });
  assert.equal(await pending, "accept");
  assert.equal(await broker.request("s", "t", request, new AbortController().signal), "decline", "unanswered cards expire");
  const controller = new AbortController();
  const aborted = broker.request("s", "t", request, controller.signal);
  controller.abort();
  assert.equal(await aborted, "decline");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events.map((event) => event.type), ["approval", "approval.closed", "approval", "approval.closed", "approval", "approval.closed"]);
  broker.connect(async () => { throw new Error("Unsupported native sync event"); });
  assert.equal(await broker.request("s", "t", request, new AbortController().signal), "decline", "an old server declines at once");
});

test("Codex questions ask the Turn's sender, refuse secrets, and survive a lost connection", async () => {
  const { answerCodexQuestion } = await import("../src/runtime/harnesses/codex-approval.js");
  const { AskBroker } = await import("../src/runtime/native/asks.js");
  const broker = new AskBroker();
  const turn = input({ sessionId: "11111111-1111-4111-8111-111111111111", turnId: "22222222-2222-4222-8222-222222222222" });
  const question = { id: "mode", header: "Mode", question: "Plan first?", isOther: true, options: [{ label: "Plan", description: "Write a plan" }, { label: "Build", description: "Start now" }] };
  const signal = new AbortController().signal;
  assert.deepEqual(await answerCodexQuestion({ itemId: "item", questions: [question] }, turn, broker, signal), { refused: "Asking requires a connected Cohub Runtime" });
  assert.match(JSON.stringify(await answerCodexQuestion({ itemId: "item", questions: [{ ...question, isSecret: true }] }, turn, broker, signal)), /secrets/);

  const asked: string[] = [];
  broker.connect(async (event) => {
    if (event.type === "ask") asked.push(event.toolCallId);
    return { ask: { id: "ask-1", status: "pending", cancelReason: null, answers: null, expiresAt: null } };
  });
  const reply = answerCodexQuestion({ itemId: "item", questions: [question] }, turn, broker, signal);
  await new Promise((resolve) => setImmediate(resolve));
  broker.connect(null);
  // The answer arrived while disconnected; asking again on reconnect reads it.
  broker.connect(async () => ({ ask: { id: "ask-1", status: "answered", cancelReason: null, answers: { q1: { type: "choice", choice: "1", text: "keep it short" } }, expiresAt: null } }));
  assert.deepEqual(await reply, { answers: { mode: { answers: ["Plan", "keep it short"] } } });
  assert.deepEqual(asked, ["item"]);
});

test("the ask broker asks again after a connection lost mid-request, and re-checks a lost push", async () => {
  const { AskBroker } = await import("../src/runtime/native/asks.js");
  const broker = new AskBroker(20);
  const call = { sessionId: "s", turnId: "t", toolCallId: "c", ask: { questions: { q1: { type: "noul" as const, instructions: "Go?" } } } };
  const pending = { ask: { id: "ask-2", status: "pending", cancelReason: null, answers: null, expiresAt: null } };
  broker.connect(async () => { broker.connect(null); throw new Error("Runtime native channel disconnected"); });
  const outcome = broker.ask(call, new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  let reads = 0;
  // Back online: the Ask opens, its push is lost, and a re-check reads the answer.
  broker.connect(async () => ++reads < 3 ? pending : { ask: { ...pending.ask, status: "answered", answers: { q1: { type: "noul", noul: true } } } });
  assert.deepEqual(await outcome, { status: "answered", answers: { q1: { type: "noul", noul: true } } });
  broker.connect(async () => { throw new Error("Turn is not running"); });
  await assert.rejects(broker.ask(call, new AbortController().signal), /Turn is not running/, "a refusal on a live connection is final");

  // Only the server says it expired: an answer given before the deadline counts, even read after reconnecting.
  const late = new AskBroker(60_000);
  late.connect(async () => ({ ask: { ...pending.ask, expiresAt: new Date(Date.now() + 30).toISOString() } }));
  const lateOutcome = late.ask(call, new AbortController().signal);
  await new Promise((resolve) => setTimeout(resolve, 10));
  late.connect(null);
  await new Promise((resolve) => setTimeout(resolve, 50));
  late.connect(async () => ({ ask: { ...pending.ask, status: "answered", answers: { q1: { type: "noul", noul: false } } } }));
  assert.deepEqual(await lateOutcome, { status: "answered", answers: { q1: { type: "noul", noul: false } } });

  const unanswered = new AskBroker(60_000);
  let checks = 0;
  unanswered.connect(async () => ({ ask: { ...pending.ask, status: ++checks > 1 ? "expired" : "pending", expiresAt: new Date(Date.now() + 30).toISOString() } }));
  assert.deepEqual(await unanswered.ask(call, new AbortController().signal), { status: "expired" });

  // An outcome that cannot be read past the deadline ends the wait with an error, never a guess.
  const refused = new AskBroker(10, 30);
  let first = true;
  refused.connect(async () => {
    if (!first) throw new Error("Turn is not running");
    first = false;
    return { ask: { ...pending.ask, expiresAt: new Date(Date.now() + 20).toISOString() } };
  });
  await assert.rejects(refused.ask(call, new AbortController().signal), /cohub ask get ask-2/);
});
