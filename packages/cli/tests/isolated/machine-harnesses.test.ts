import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { endpointConfig } from "../fixtures/machine-config.js";
import { piSessionDirectoryName } from "../../src/runtime/harnesses/pi.js";

const until = async (what: string, done: () => boolean, detail = () => "", ms = 20_000) => {
  for (const deadline = Date.now() + ms; !done();) {
    if (Date.now() > deadline) assert.fail(`Timed out: ${what}\n${detail()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

test("a machine runs its owner's Harnesses in the folders it serves, and stops with sandboxd or the binding", { skip: process.platform === "win32", timeout: 60_000 }, async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mh-")));
  const [mine, shared, refused] = ["mine", "shared", "refused"].map((name) => ({ spaceId: crypto.randomUUID(), root: join(home, "work", name), binding: "b1" })) as [Served, Served, Served];
  type Served = { spaceId: string; root: string; binding: string };
  shared.root = join(mine.root, "separate");
  for (const { root } of [mine, shared, refused]) mkdirSync(root, { recursive: true });

  const asked: string[] = [];
  const server = createServer((req, res) => {
    const spaceId = req.url?.split("/")[4] ?? "";
    asked.push(spaceId);
    // An API from before machines ran Harnesses has no such route until it is updated.
    if (spaceId === mine.spaceId && asked.filter((id) => id === spaceId).length === 1) return void res.writeHead(404).end();
    const allowed = req.headers["x-machine-credential"] === "chm_test" && spaceId === mine.spaceId;
    res.writeHead(allowed ? 200 : 403, { "content-type": "application/json" });
    res.end(JSON.stringify(allowed ? { token: "machine-token", expiresAt: new Date(Date.now() + 600_000).toISOString() } : { message: "no" }));
  });
  type Hello = { type: string; token: string; spaceId: string; capabilities: { harnesses: string[]; models: unknown[] } };
  const connected = new Map<string, Hello>();
  const synced: unknown[] = [];
  const connectionId = crypto.randomUUID();
  let sync: { state: string; done: number; failed: number } | undefined;
  let failOnce = true;
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    let spaceId = "";
    socket.on("message", (raw) => {
      const frame = JSON.parse(String(raw)) as Hello;
      if (frame.type === "runtime.hello") {
        spaceId = frame.spaceId;
        connected.set(spaceId, frame);
        socket.send(JSON.stringify({ type: "runtime.ready", connectionId, features: ["chatSync"] }));
      }
      if (frame.type === "runtime.chat.sync") sync = JSON.parse(String(raw)).chatSync;
      if (frame.type === "runtime.native") {
        const { requestId, event } = frame as unknown as { requestId: string; event: { type: string; input: { turns: Array<{ turnId: string }> } } };
        if (event.type === "ingest" && failOnce) {
          failOnce = false;
          socket.send(JSON.stringify({ type: "runtime.native.result", requestId, error: "Temporary failure" }));
          return;
        }
        if (event.type === "ingest") synced.push(event.input);
        socket.send(JSON.stringify({ type: "runtime.native.result", requestId, result: event.type === "ingest" ? { sessionId: crypto.randomUUID(), turns: event.input.turns.map(({ turnId }) => ({ turnId, sessionId: crypto.randomUUID(), settled: true, created: true })) } : { turns: [] } }));
      }
      if (frame.type === "runtime.heartbeat") socket.send(JSON.stringify({ type: "runtime.heartbeat" }));
    });
    socket.on("close", () => connected.delete(spaceId));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `127.0.0.1:${address.port}`;

  // Only the login shell knows where the user's Harnesses are, as for a service.
  const bin = join(home, "bin");
  mkdirSync(bin);
  const pi = fileURLToPath(new URL("../fixtures/runtime-pi.mjs", import.meta.url));
  chmodSync(pi, 0o755);
  symlinkSync(pi, join(bin, "pi"));
  writeFileSync(join(home, ".profile"), `PATH="${bin}:${dirname(process.execPath)}:/usr/bin:/bin"\nexport PATH\n`);
  const env = { HOME: home, SHELL: "/bin/sh", PATH: "/usr/bin:/bin", ENV: "dev", COHUB_BASE_URL: `http://${origin}`, COHUB_WS_URL: `ws://${origin}/ws`, COHUB_CLI_AUTO_UPDATE: "0" };
  const path = endpointConfig(env);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ apiUrl: `http://${origin}`, machineId: "m-1", name: "studio", credential: "chm_test", roots: [mine.root, shared.root] }));
  const spacesFile = path.replace(/\.json$/, "-spaces.json");
  const served = (...items: Served[]) => writeFileSync(spacesFile, JSON.stringify(items));
  served(mine, shared, refused);

  const writeChat = (cwd: string, text: string) => {
    const chats = join(home, ".pi", "agent", "sessions", piSessionDirectoryName(cwd));
    mkdirSync(chats, { recursive: true });
    const timestamp = new Date(Date.now() - 60_000).toISOString(), chat = crypto.randomUUID();
    writeFileSync(join(chats, `${chat}.jsonl`), [
      { type: "session", version: 3, id: chat, cwd, timestamp },
      { type: "message", id: "u1", parentId: null, timestamp, message: { role: "user", content: text } },
      { type: "message", id: "a1", parentId: "u1", timestamp, message: { role: "assistant", content: [{ type: "text", text: "answered" }], stopReason: "stop" } },
    ].map((row) => `${JSON.stringify(row)}\n`).join(""));
    utimesSync(join(chats, `${chat}.jsonl`), new Date(timestamp), new Date(timestamp));
    return chat;
  };
  const chat = writeChat(mine.root, "asked in the terminal");
  writeChat(shared.root, "not mine");

  const sandboxd = spawn("/bin/sleep", ["60"]);
  const host = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "../../src/index.ts"), "machine", "harnesses", String(sandboxd.pid)], { env, cwd: join(import.meta.dirname, "../.."), stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  host.stdout.on("data", (chunk) => { output += chunk; });
  t.after(async () => {
    sandboxd.kill("SIGKILL");
    if (host.exitCode === null) {
      host.kill("SIGTERM");
      await once(host, "exit");
    }
    for (const socket of sockets.clients) socket.terminate();
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });

  await until("connected", () => connected.has(mine.spaceId), () => output);
  const hello = connected.get(mine.spaceId);
  assert.equal(hello?.token, "machine-token");
  assert.deepEqual(hello?.capabilities.harnesses, ["pi"]);
  assert.ok(asked.includes(shared.spaceId), "the owner's token is asked for each Space");
  assert.equal(asked.includes(refused.spaceId), false, "a folder no longer allowed runs nothing");
  assert.equal(connected.size, 1);
  await until("automatic history import attempted without a consent file", () => sync?.state === "degraded" && sync.failed === 1, () => JSON.stringify({ sync, failOnce, output }));
  for (const socket of sockets.clients) socket.send(JSON.stringify({ type: "runtime.chat.import", spaceId: mine.spaceId, connectionId, filter: { nativeSessionId: chat } }));
  await until("retried the chat on the live connection", () => sync?.state === "watching" && sync.done === 1, () => output);
  assert.match(JSON.stringify(synced), /asked in the terminal/);
  writeChat(mine.root, "after startup");
  await until("watched new chats", () => JSON.stringify(synced).includes("after startup"), () => output);
  assert.equal(synced.length, 2);

  served(shared);
  await until("stopped after unserve", () => !connected.has(mine.spaceId), () => output, 10_000);
  writeChat(mine.root, "while offline");
  served(mine, shared);
  await until("started again", () => connected.has(mine.spaceId), () => output);
  await until("caught up on restart", () => JSON.stringify(synced).includes("while offline"), () => output);
  assert.equal(synced.length, 3);
  const exited = once(host, "exit");
  sandboxd.kill("SIGKILL");
  await exited;
  await until("stopped with sandboxd", () => connected.size === 0, () => output, 5_000);
});
