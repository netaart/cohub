import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { mock, test } from "node:test";

process.env.LOG_LEVEL = "silent";

class FakeWebSocket extends EventEmitter {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly sent: string[] = [];
  readonly raw = { bytesRead: 0 };
  pings = 0;
  readyState = FakeWebSocket.CONNECTING;

  constructor(readonly url: string, readonly options?: { headers?: Record<string, string> }) {
    super();
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.emit("upgrade", { socket: this.raw });
    this.readyState = FakeWebSocket.OPEN;
    this.emit("open");
  }

  receive(message: unknown) {
    this.emit("message", Buffer.from(JSON.stringify(message)));
  }

  send(data: string) {
    this.sent.push(data);
  }

  ping() {
    this.pings += 1;
  }

  fail(error: Error) {
    this.emit("error", error);
    this.finishClose(1006, "");
  }

  close(code = 1000, reason = "") {
    this.finishClose(code, reason);
  }

  terminate() {
    this.finishClose(1006, "");
  }

  private finishClose(code: number, reason: string) {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    queueMicrotask(() => this.emit("close", code, Buffer.from(reason)));
  }
}

mock.module("ws", { exports: { default: FakeWebSocket } });

const {
  disconnectSandboxWsClient,
  getSandboxClientConnection,
  hasPendingSandboxRequests,
  startSandboxWsClient,
  waitForSandboxConnection,
} = await import("./ws-client.js");

function beginAttach(socket: FakeWebSocket, spaceId: string) {
  socket.open();
  socket.receive({
    version: "1",
    type: "sandbox.heartbeat",
    spaceId,
    sandboxId: "sandbox-test",
    timestamp: Date.now(),
    status: "ready",
  });
  const attachRequest = socket.sent
    .map((value) => JSON.parse(value) as { type: string; requestId: string })
    .find((message) => message.type === "session.attach");
  assert.ok(attachRequest);
  return attachRequest.requestId;
}

function finishAttach(socket: FakeWebSocket, spaceId: string, requestId: string, connectionId: string) {
  socket.receive({
    version: "1",
    type: "session.attach.ok",
    spaceId,
    sandboxId: "sandbox-test",
    timestamp: Date.now(),
    requestId,
    connectionId,
    identity: "agent-test",
  });
}

function attach(socket: FakeWebSocket, spaceId: string, connectionId: string) {
  finishAttach(socket, spaceId, beginAttach(socket, spaceId), connectionId);
}

test("authentication rejection refreshes the endpoint and credentials together", async () => {
  for (const nextWsUrl of ["ws://old.test/sandbox", "ws://new.test/sandbox"]) {
    const spaceId = `space-auth-refresh-${nextWsUrl}`;
    FakeWebSocket.instances = [];
    try {
      await startSandboxWsClient({
        spaceId,
        wsUrl: "ws://old.test/sandbox",
        identity: "agent-test",
        headers: { "x-worker-secret": "old-relay-secret" },
        hooks: {
          onRefreshConnection: () => ({ wsUrl: nextWsUrl, headers: { authorization: "Bearer new-instance-token" } }),
        },
      });
      const rejected = FakeWebSocket.instances[0];
      assert.ok(rejected);
      rejected.fail(new Error("Unexpected server response: 401"));
      await delay(400);
      const replacement = FakeWebSocket.instances[1];
      assert.ok(replacement);
      assert.equal(replacement.url, nextWsUrl);
      assert.deepEqual(replacement.options?.headers, { authorization: "Bearer new-instance-token" });
      attach(replacement, spaceId, "connection-authenticated");
      await waitForSandboxConnection(spaceId, 100);
    } finally {
      disconnectSandboxWsClient(spaceId, "test cleanup");
      for (const socket of FakeWebSocket.instances) socket.terminate();
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
});

test("a superseded connection attempt cannot replace the current connection", async () => {
  const spaceId = "space-stale-attach";
  FakeWebSocket.instances = [];

  try {
    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://stale.test/sandbox",
      identity: "agent-test",
    });
    const staleSocket = FakeWebSocket.instances[0];
    assert.ok(staleSocket);
    const staleAttachRequestId = beginAttach(staleSocket, spaceId);

    disconnectSandboxWsClient(spaceId, "endpoint replaced");
    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://ready.test/sandbox",
      identity: "agent-test",
    });
    const replacementSocket = FakeWebSocket.instances[1];
    assert.ok(replacementSocket);
    attach(replacementSocket, spaceId, "connection-current");
    const currentConnection = await waitForSandboxConnection(spaceId, 100);

    finishAttach(staleSocket, spaceId, staleAttachRequestId, "connection-stale");
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.equal(getSandboxClientConnection(spaceId), currentConnection);
    assert.equal(replacementSocket.readyState, FakeWebSocket.OPEN);
  } finally {
    disconnectSandboxWsClient(spaceId, "test cleanup");
    for (const socket of FakeWebSocket.instances) socket.terminate();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});

test("a Space bound to another folder replaces its connection", async () => {
  const spaceId = "space-rebound";
  FakeWebSocket.instances = [];

  try {
    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://one.test/sandbox",
      identity: "agent-test",
      binding: "machine:m:one",
    });
    const first = FakeWebSocket.instances[0];
    assert.ok(first);
    attach(first, spaceId, "connection-one");
    const firstConnection = await waitForSandboxConnection(spaceId, 100);

    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://two.test/sandbox",
      identity: "agent-test",
      binding: "machine:m:two",
    });
    const second = FakeWebSocket.instances[1];
    assert.ok(second);
    attach(second, spaceId, "connection-two");
    const secondConnection = await waitForSandboxConnection(spaceId, 100);
    await new Promise<void>((resolve) => setImmediate(resolve));

    assert.notEqual(secondConnection, firstConnection);
    assert.equal(FakeWebSocket.instances.length, 2);
    assert.equal(first.readyState, FakeWebSocket.CLOSED);
    assert.equal(getSandboxClientConnection(spaceId), secondConnection);
  } finally {
    disconnectSandboxWsClient(spaceId, "test cleanup");
    for (const socket of FakeWebSocket.instances) socket.terminate();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});

test("disconnect and restart cannot revive a run loop waiting in reconnect backoff", async () => {
  const spaceId = "space-run-generation";
  FakeWebSocket.instances = [];

  let resolveConnectionError: (() => void) | undefined;
  const connectionError = new Promise<void>((resolve) => {
    resolveConnectionError = resolve;
  });

  try {
    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://stale.test/sandbox",
      identity: "agent-test",
      hooks: {
        onConnectionError: () => resolveConnectionError?.(),
      },
    });
    const staleSocket = FakeWebSocket.instances[0];
    assert.ok(staleSocket);
    staleSocket.fail(new Error("connect ECONNREFUSED 10.0.0.1:8788"));
    await connectionError;
    await new Promise<void>((resolve) => setImmediate(resolve));

    disconnectSandboxWsClient(spaceId, "endpoint replaced");
    await startSandboxWsClient({
      spaceId,
      wsUrl: "ws://ready.test/sandbox",
      identity: "agent-test",
    });
    const replacementSocket = FakeWebSocket.instances[1];
    assert.ok(replacementSocket);
    attach(replacementSocket, spaceId, "connection-current");
    await waitForSandboxConnection(spaceId, 100);

    await delay(500);
    assert.equal(
      FakeWebSocket.instances.length,
      2,
      "the superseded run loop must not reconnect after its backoff finishes",
    );
  } finally {
    disconnectSandboxWsClient(spaceId, "test cleanup");
    for (const socket of FakeWebSocket.instances) socket.terminate();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});

async function withAttachedConnection(spaceId: string, run: (socket: FakeWebSocket, advance: (ms: number) => void) => Promise<void>) {
  FakeWebSocket.instances = [];
  mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  try {
    await startSandboxWsClient({ spaceId, wsUrl: "ws://relay.test/sandbox", identity: "agent-test" });
    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    attach(socket, spaceId, `connection-${spaceId}`);
    await run(socket, (ms) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 5_000) mock.timers.tick(5_000);
    });
  } finally {
    mock.timers.reset();
    disconnectSandboxWsClient(spaceId, "test cleanup");
    for (const socket of FakeWebSocket.instances) socket.terminate();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

test("cancelling a waiter or RPC leaves the shared connection usable", async (t) => {
  const spaceId = "space-abort";
  await startSandboxWsClient({ spaceId, wsUrl: "ws://relay.test/sandbox", identity: "agent-test" });
  t.after(() => disconnectSandboxWsClient(spaceId, "test cleanup"));
  const socket = FakeWebSocket.instances.at(-1);
  assert.ok(socket);
  const waiter = new AbortController();
  const cancelled = waitForSandboxConnection(spaceId, 1000, waiter.signal);
  const waiting = waitForSandboxConnection(spaceId, 1000);
  waiter.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  attach(socket, spaceId, "connection-current");

  const connection = await waiting;
  const controller = new AbortController();
  const options = { spaceId, sandboxId: connection.sandboxId, signal: controller.signal, requestId: "cancel" };
  const pending = connection.request("fs.stat", { path: "." }, options);
  socket.receive({ type: "rpc.accepted", requestId: "cancel", opId: "op" });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(hasPendingSandboxRequests(spaceId), false);
  const sent = socket.sent.length;
  await assert.rejects(connection.request("fs.stat", { path: "." }, options), { name: "AbortError" });
  assert.equal(socket.sent.length, sent);
  assert.equal(socket.readyState, FakeWebSocket.OPEN);
});

test("send errors fail unsent requests but cannot discard an accepted operation", async () => {
  const spaceId = "space-send-failure";
  await withAttachedConnection(spaceId, async (socket) => {
    const connection = getSandboxClientConnection(spaceId);
    assert.ok(connection);
    const options = { spaceId, sandboxId: connection.sandboxId };
    socket.send = (_data: string, callback?: (error: Error) => void) => queueMicrotask(() => callback?.(new Error("write failed")));
    const failed = connection.request("fs.stat", { path: "." }, options);
    await assert.rejects(failed, { rpcErrorCode: "IO_ERROR", transportReason: "write failed" });
    assert.equal(hasPendingSandboxRequests(spaceId), false);
    const ids = { requestId: "accepted", opId: "op" };
    const accepted = connection.request("fs.stat", { path: "." }, { ...options, requestId: ids.requestId });
    socket.receive({ type: "rpc.accepted", ...ids });
    queueMicrotask(() => socket.receive({ type: "rpc.completed", ...ids, result: { path: "." } }));
    assert.deepEqual(await accepted, { path: "." });
  });
});

test("a half-open connection is terminated and rejects both pending and subsequent RPCs", async () => {
  const spaceId = "space-half-open";
  await withAttachedConnection(spaceId, async (socket, advance) => {
    const connection = getSandboxClientConnection(spaceId);
    assert.ok(connection);
    const pending = connection.request("fs.tree", { path: "." }, { spaceId, sandboxId: "sandbox-test" });
    const sent = socket.sent.at(-1);
    assert.ok(sent);
    const request = JSON.parse(sent) as { requestId: string };
    socket.receive({ version: "1", type: "rpc.accepted", spaceId, sandboxId: "sandbox-test", timestamp: Date.now(), requestId: request.requestId, opId: "op-1" });

    advance(15_000);
    assert.equal(socket.readyState, FakeWebSocket.OPEN);
    assert.ok(socket.pings > 0, "silence triggers a ping before giving up");

    advance(10_000);
    assert.equal(socket.readyState, FakeWebSocket.CLOSED);
    await new Promise<void>((resolve) => setImmediate(resolve));
    mock.timers.tick(3_000);
    await assert.rejects(pending, /connection/i);

    const stale = connection.request("fs.read", { path: "AGENTS.md" }, { spaceId, sandboxId: connection.sandboxId });
    assert.equal(hasPendingSandboxRequests(spaceId), false);
    await assert.rejects(stale, { rpcErrorCode: "IO_ERROR", message: "Sandbox connection lost." });
  });
});

test("byte progress and pongs keep a healthy connection alive", async () => {
  await withAttachedConnection("space-slow-frame", async (socket, advance) => {
    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      socket.raw.bytesRead += 64 * 1024;
      advance(5_000);
    }
    assert.equal(socket.pings, 0);
    for (let elapsed = 0; elapsed < 60_000; elapsed += 5_000) {
      const pings = socket.pings;
      advance(5_000);
      if (socket.pings > pings) socket.emit("pong");
    }
    assert.equal(socket.readyState, FakeWebSocket.OPEN);
  });
});
