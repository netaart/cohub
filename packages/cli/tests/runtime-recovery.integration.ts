import assert from "node:assert/strict";
import { testNativeRuntime, type TestNativeRuntime } from "./fixtures/runtime-native.js";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocketServer } from "ws";
import type { RuntimeRegistration, RuntimeTurnInput } from "@cohub/protocol";
import { createRuntimeRelay } from "../../../apps/gateway/src/relay/runtime-relay.js";
import { exchangeRuntimeTurn, RuntimeExecutionUncertainError } from "../../../apps/agent/src/runtime/exchange.js";
import { serveRuntime } from "../src/runtime/connection.js";

for (const harness of ["pi", "codex"] as const) test(`${harness}: cold Runtime restart recovers after the original exchange expires, without a Harness executable`, { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "cohub-runtime-recover-"));
  const server = createServer(), sockets = new WebSocketServer({ noServer: true });
  const spaceId = crypto.randomUUID();
  let registration: RuntimeRegistration | null = null;
  let port = 0, wakeups = 0, dropResult = true;
  let onReady = () => {};
  const relay = createRuntimeRelay({ secret: "secret", endpoint: (_space, connection) => `ws://127.0.0.1:${port}/peer?connection=${connection}`, authorize: async () => ({ ok: true, userId: "owner" }),
    claim: async (_space, record) => { if (registration) return false; registration = record; return true; },
    renew: async (_space, record) => registration === record,
    release: async (_space, record) => { if (registration === record) registration = null; },
    recover: async () => { wakeups++; },
  });
  server.on("upgrade", (request, socket, head) => sockets.handleUpgrade(request, socket, head, (ws) => {
    if (request.url?.startsWith("/peer")) {
      const send = ws.send.bind(ws);
      ws.send = ((data: string, ...args: unknown[]) => {
        if (dropResult && JSON.parse(String(data)).event?.type === "turn.end") {
          for (const connected of sockets.clients) connected.terminate();
          return;
        }
        Reflect.apply(send, ws, [data, ...args]);
      }) as typeof ws.send;
      relay.peer(ws, request, spaceId);
    } else relay.control(ws);
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string"); port = address.port;
  let controller = new AbortController();
  let runtime: TestNativeRuntime = await testNativeRuntime({ spaceId, root, harnesses: [harness] });
  const start = () => serveRuntime({ spaceId, cwd: root, url: `ws://127.0.0.1:${port}/runtime`, capabilities: { harnesses: [harness], models: [] }, token: async () => "token", signal: controller.signal, executor: runtime.native.executor, onReady: () => onReady() });
  let ready = new Promise<void>((resolve) => { onReady = resolve; });
  let running = start();
  const turnId = crypto.randomUUID(), userMessageId = crypto.randomUUID();
  const turn: RuntimeTurnInput = { spaceId, sessionId: crypto.randomUUID(), turnId, userMessageId, harness, accessMode: "full_access",
    messages: [
      { turnId: crypto.randomUUID(), userMessageId: crypto.randomUUID(), userId: "earlier-author", content: [{ type: "text", text: "original batch input" }] },
      { turnId, userMessageId, userId: "author", content: [{ type: "text", text: "continue" }] },
    ], context: { complete: true, revision: "initial", throughTurnId: null, messages: [] } };
  const endpoint = async () => { if (!registration) throw new Error("offline"); return registration.endpoint; };
  let commits = 0;
  try {
    await ready;
    await assert.rejects(() => exchangeRuntimeTurn({ input: turn, requestId: turn.turnId, signal: new AbortController().signal, endpoint, headers: { "x-worker-secret": "secret" }, reconnectMs: 10,
      event: async () => {},
    }), RuntimeExecutionUncertainError);
    controller.abort(); await running; await runtime.close();
    runtime = await testNativeRuntime({ spaceId, root, harnesses: [harness], executables: { [harness]: join(root, "missing-harness-binary") } });
    const receipt = await runtime.native.executor.results.recover(turn); assert(receipt);
    const native = await readFile(receipt.session.path, "utf8");
    assert(native.includes("original batch input")); assert(!native.includes("earlier-author"));
    controller = new AbortController(); dropResult = false;
    ready = new Promise<void>((resolve) => { onReady = resolve; });
    running = start();
    await ready;
    await exchangeRuntimeTurn({ input: turn, recovery: true, signal: new AbortController().signal, endpoint, headers: { "x-worker-secret": "secret" },
      event: async (event, send, requestId) => {
        assert(["message.commit", "turn.end"].includes(event.type), "recovery cannot execute, stream new work, or request context");
        if (event.type === "turn.end") { commits++; send({ type: "turn.ack", requestId, turnId: turn.turnId, revision: "completed" }); }
      },
    });
    assert.equal(commits, 1); assert(wakeups >= 2);
    assert.equal(await readFile(receipt.session.path, "utf8"), native, "no model/tool replay");
    const next = await runtime.native.executor.sessions.prepare({ ...turn, cwd: root, turnId: crypto.randomUUID(), context: { complete: false, throughTurnId: turn.turnId, revision: "completed", messages: [] }, resumable: () => true });
    assert.equal(next.resume, "native");
    const unknown = { ...turn, sessionId: crypto.randomUUID(), turnId: crypto.randomUUID() };
    await assert.rejects(() => exchangeRuntimeTurn({ input: unknown, recovery: true, signal: new AbortController().signal, endpoint, headers: { "x-worker-secret": "secret" }, event: async () => { assert.fail("unknown execution must not fabricate a result"); } }), RuntimeExecutionUncertainError);
    assert.equal(await runtime.native.executor.results.recover(unknown), null);
  } finally {
    controller.abort(); await running; await runtime.close();
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>((resolve) => sockets.close(() => server.close(() => resolve())));
    await rm(root, { recursive: true, force: true });
  }
});

test("a recovery learns that a detached Turn still runs, and a stop reaches it", { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "cohub-runtime-running-"));
  const server = createServer(), sockets = new WebSocketServer({ noServer: true });
  const spaceId = crypto.randomUUID(), turnId = crypto.randomUUID(), sessionId = crypto.randomUUID();
  const registered: { current: RuntimeRegistration | null } = { current: null };
  let port = 0;
  const relay = createRuntimeRelay({ secret: "secret", endpoint: (_space, connection) => `ws://127.0.0.1:${port}/peer?connection=${connection}`, authorize: async () => ({ ok: true, userId: "owner" }),
    claim: async (_space, record) => { registered.current = record; return true; },
    renew: async () => true,
    update: async (_space, _previous, next) => { registered.current = next; return true; },
    release: async (_space, record) => { if (registered.current === record) registered.current = null; },
  });
  server.on("upgrade", (request, socket, head) => sockets.handleUpgrade(request, socket, head, (ws) => {
    if (request.url?.startsWith("/peer")) relay.peer(ws, request, spaceId); else relay.control(ws);
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string"); port = address.port;
  const controller = new AbortController();
  const runtime = await testNativeRuntime({ spaceId, root, harnesses: ["pi"] });
  let onReady = () => {};
  const nextReady = () => new Promise<void>((resolve) => { onReady = resolve; });
  const ready = nextReady();
  const running = serveRuntime({ spaceId, cwd: root, url: `ws://127.0.0.1:${port}/runtime`, capabilities: { harnesses: ["pi"], models: [] }, token: async () => "token", signal: controller.signal, executor: runtime.native.executor, onReady: () => onReady() });
  const turn: RuntimeTurnInput = { spaceId, sessionId, turnId, userMessageId: turnId, harness: "pi", accessMode: "full_access",
    messages: [{ turnId, userMessageId: turnId, userId: "author", content: [{ type: "text", text: "wait for abort" }] }], context: { complete: true, revision: "initial", throughTurnId: null, messages: [] } };
  const exchange = { input: turn, signal: new AbortController().signal, endpoint: async () => { if (!registered.current) throw new Error("offline"); return registered.current.endpoint; }, headers: { "x-worker-secret": "secret" } };
  try {
    await ready;
    const reconnected = nextReady();
    await assert.rejects(exchangeRuntimeTurn({ ...exchange, requestId: turnId, reconnectMs: 0, event: async (event) => { if (event.type === "text.delta") await relay.closeAll(); } }), RuntimeExecutionUncertainError);
    await reconnected;
    let reported = 0;
    const stopReasons: Array<string | null | undefined> = [];
    await exchangeRuntimeTurn({ ...exchange, recovery: true, ackMs: 1000,
      onRunning: async () => { reported++; setTimeout(() => relay.stop({ spaceId, sessionId, turnId }), 1500); },
      event: async (event, send, requestId) => {
        if (event.type !== "turn.end") return;
        stopReasons.push(event.message.stopReason);
        send({ type: "turn.ack", requestId, turnId, revision: "completed" });
      },
    });
    assert.equal(reported, 1, "a running Turn outlasts the wait for a saved result");
    assert.deepEqual(stopReasons, ["aborted"]);
  } finally {
    controller.abort(); await running; await runtime.close();
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>((resolve) => sockets.close(() => server.close(() => resolve())));
    await rm(root, { recursive: true, force: true });
  }
});
