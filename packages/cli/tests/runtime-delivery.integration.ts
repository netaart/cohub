import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type WebSocket from "ws";
import { WebSocketServer } from "ws";
import type { RuntimeExecutionEvent, RuntimeRegistration, RuntimeTurnInput } from "@cohub/protocol";
import { createRuntimeRelay } from "../../../apps/gateway/src/relay/runtime-relay.js";
import { exchangeRuntimeTurn, type RuntimeExchangeOptions } from "../../../apps/agent/src/runtime/exchange.js";
import { serveRuntime, type Execution } from "../src/runtime/connection.js";
import { ExecutionResults } from "../src/runtime/native/results.js";
import { testNativeRuntime } from "./fixtures/runtime-native.js";

type Commit = Extract<RuntimeExecutionEvent, { type: "message.commit" }>;
const commit = (ordinal: number, text: string): Commit => ({ type: "message.commit", message: { ordinal, content: [{ type: "text", text }], stopReason: "tool_use" } });
const end = (ordinal: number): Extract<RuntimeExecutionEvent, { type: "turn.end" }> => ({ type: "turn.end", resume: "native", message: { ordinal, content: [{ type: "text", text: "done" }], stopReason: "stop" } });
const until = async (done: () => boolean | Promise<boolean>) => { while (!await done()) await new Promise((resolve) => setTimeout(resolve, 10)); };

/** A real Gateway relay and Runtime; `exchange` plays the Agent with an in-memory database. */
async function stack(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "cohub-runtime-delivery-"));
  const spaceId = crypto.randomUUID();
  const server = createServer(), sockets = new WebSocketServer({ noServer: true });
  const controls = new Set<WebSocket>(), peers = new Set<WebSocket>();
  const registered: { current: RuntimeRegistration | null } = { current: null };
  let port = 0;
  const relay = createRuntimeRelay({
    secret: "secret", endpoint: (_space, connection) => `ws://127.0.0.1:${port}/peer?connection=${connection}`,
    authorize: async () => ({ ok: true, userId: "owner" }),
    claim: async (_space, record) => { registered.current = record; return true; },
    renew: async () => true,
    update: async (_space, _previous, next) => { registered.current = next; return true; },
    release: async (_space, record) => { if (registered.current === record) registered.current = null; },
  });
  server.on("upgrade", (request, socket, head) => sockets.handleUpgrade(request, socket, head, (ws) => {
    const group = request.url?.startsWith("/peer") ? peers : controls;
    group.add(ws); ws.once("close", () => group.delete(ws));
    if (group === peers) relay.peer(ws, request, spaceId); else relay.control(ws, request);
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string"); port = address.port;
  const runtime = await testNativeRuntime({ spaceId, root, harnesses: ["pi"] });
  const controller = new AbortController();
  const executions = new Map<string, Execution>();
  const running = serveRuntime({ spaceId, cwd: root, url: `ws://127.0.0.1:${port}/runtime`, capabilities: { harnesses: ["pi"], models: [] }, token: async () => "token", signal: controller.signal, executor: runtime.native.executor, executions, onReady: () => {} });
  t.after(async () => {
    controller.abort(); await running; await runtime.close();
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>((resolve) => sockets.close(() => server.close(() => resolve())));
    await rm(root, { recursive: true, force: true });
  });
  await until(() => registered.current !== null);

  const turn = (text: string, sessionId: string = crypto.randomUUID()): RuntimeTurnInput => {
    const turnId = crypto.randomUUID();
    return { spaceId, sessionId, turnId, userMessageId: turnId, harness: "pi", accessMode: "full_access", messages: [{ turnId, userMessageId: turnId, userId: "author", content: [{ type: "text", text }] }], context: { complete: true, revision: "initial", throughTurnId: null, messages: [] } };
  };
  const exchange = (input: RuntimeTurnInput, committed: Map<number, Commit>, options: Partial<RuntimeExchangeOptions> = {}, onEvent: (event: RuntimeExecutionEvent) => void | Promise<void> = () => {}) => exchangeRuntimeTurn({
    input, requestId: options.recovery ? undefined : input.turnId, signal: new AbortController().signal, headers: { "x-worker-secret": "secret" }, reconnectMs: 5000,
    persisted: () => [...committed.keys()],
    endpoint: async () => { if (!registered.current) throw new Error("offline"); return registered.current.endpoint; },
    event: async (event, send, requestId) => {
      await onEvent(event);
      if (event.type === "message.commit") { committed.set(event.message.ordinal, event); send({ type: "turn.committed", requestId, ordinal: event.message.ordinal }); }
      if (event.type === "turn.end") send({ type: "turn.ack", requestId, turnId: input.turnId, revision: "completed" });
    },
    ...options,
  });
  const { results } = runtime.native.executor;
  const save = async (input: RuntimeTurnInput, events: Parameters<typeof results.record>[3]) => await new ExecutionResults(runtime.stateRoot).record({ harness: "pi", nativeSessionId: crypto.randomUUID(), path: join(root, "missing.jsonl"), cwd: root }, input, null, events);
  return { relay, controls, peers, executions, results, turn, exchange, save };
}

test("a result larger than any send buffer arrives complete across disconnects, each connection continuing the last", { timeout: 40_000 }, async (t) => {
  const { controls, results, turn, exchange, save } = await stack(t);
  const large = turn("large"), count = 60;
  await save(large, [...Array.from({ length: count }, (_, ordinal) => commit(ordinal, `${ordinal}:${"x".repeat(700_000)}`)), end(count)]);
  const committed = new Map<number, Commit>();
  const cuts = new Set([10, 25, 40]);
  let received = 0, ended = 0;
  await exchange(large, committed, { recovery: true, ackMs: 3000 }, (event) => {
    if (event.type === "turn.end") { ended++; assert.equal(committed.size, count, "the result comes after everything before it"); }
    if (event.type !== "message.commit") return;
    received++;
    if (cuts.delete(event.message.ordinal)) for (const socket of controls) socket.terminate();
  });
  assert.equal(ended, 1);
  assert.deepEqual([...committed.keys()], Array.from({ length: count }, (_, ordinal) => ordinal));
  for (const [ordinal, { message }] of committed) assert(message.content[0]?.type === "text" && message.content[0].text.startsWith(`${ordinal}:`));
  assert.equal(received, count, "nothing persisted is sent again");
  assert.equal(await results.unconfirmed(), false);
});

test("a reconnected Turn streams on from the message it was writing", { timeout: 20_000 }, async (t) => {
  const { controls, turn, exchange } = await stack(t);
  const input = turn("slow transport test");
  const events: RuntimeExecutionEvent[] = [];
  let cut = false;
  await exchange(input, new Map(), {}, (event) => {
    if (cut) events.push(event);
    if (event.type !== "text.delta" || cut) return;
    cut = true;
    for (const socket of controls) socket.terminate();
  });
  const joined = events.findIndex((event) => event.type === "message.start");
  assert.deepEqual(events[joined + 1], { type: "content.replace", ordinal: 0, content: [{ type: "text", text: "你好 new session" }] });
  assert.equal(events.at(-1)?.type, "turn.end");
});

test("a confirmed stop ends the local Turn, stops it being reported and lets the Session continue", { timeout: 20_000 }, async (t) => {
  const { relay, peers, executions, results, turn, exchange } = await stack(t);
  const input = turn("wait for abort");
  await assert.rejects(exchange(input, new Map(), { reconnectMs: 0 }, (event) => { if (event.type === "text.delta") for (const peer of peers) peer.terminate(); }));
  const settled = { type: "runtime.turn.settled" as const, spaceId: input.spaceId, sessionId: input.sessionId, turnId: input.turnId };
  relay.settle({ ...settled, resolved: false });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert(executions.has(input.turnId), "only a confirmed stop ends a running Turn");
  relay.settle({ ...settled, resolved: true });
  await until(async () => executions.size === 0 && !await results.unconfirmed());
  for await (const pending of results.pendingBatches()) assert.fail(`still reported: ${JSON.stringify(pending)}`);
  let ended = 0;
  await exchange(turn("next", input.sessionId), new Map(), {}, (event) => { if (event.type === "turn.end") ended++; });
  assert.equal(ended, 1);
});

for (const lost of ["controls", "peers"] as const) test(`a Turn that lost its connection before it began runs once the connection is back (${lost})`, { timeout: 20_000 }, async (t) => {
  const { turn, exchange, save, ...sockets } = await stack(t);
  const previous = turn("finished"), input = turn("continue", previous.sessionId);
  await save(previous, [end(0)]);
  input.context.complete = false;
  let asked = 0, ended = 0;
  await exchange(input, new Map(), { event: async (event, send, requestId) => {
    if (event.type === "context.required") {
      if (++asked === 1) for (const socket of sockets[lost]) socket.terminate();
      else send({ type: "session.context", requestId, context: { ...input.context, complete: true, settledTurnIds: event.pendingTurnIds } });
    }
    if (event.type === "turn.end") { ended++; send({ type: "turn.ack", requestId, turnId: input.turnId, revision: "completed" }); }
  } });
  assert.deepEqual([asked, ended], [2, 1]);
});

test("a stop that arrives before the Turn began keeps it from running", { timeout: 20_000 }, async (t) => {
  const { executions, results, turn, exchange } = await stack(t);
  const recover = results.recover.bind(results), stop = new AbortController();
  results.recover = async (...args) => { stop.abort(); await new Promise((resolve) => setTimeout(resolve, 200)); return recover(...args); };
  const input = turn("continue");
  await assert.rejects(exchange(input, new Map(), { signal: stop.signal }, (event) => { assert.fail(`ran after the stop: ${event.type}`); }), /Stopped before/);
  assert.equal(executions.size, 0);
});
