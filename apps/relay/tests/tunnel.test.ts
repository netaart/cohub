import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { DISPLAY_LIVE_PROTOCOL, DISPLAY_LIVE_TOKEN, MACHINE_CREDENTIAL_HEADER, MACHINE_RUN_STATE_HEADER, RELAY_CALLBACK_HEADER, type RelayEvent, type RelayScope, type RelayServing } from "@cohub/protocol/relay";
import {
  disconnectSandboxWsClient,
  relayControlUrl,
  relayMachineUrl,
  relayRunOutputUrl,
  signRelayToken,
  startSandboxWsClient,
  verifyRelayCallbackToken,
  waitForSandboxConnection,
} from "@cohub/sandbox-client";
import { unstable_startWorker } from "wrangler";
import { WebSocket, WebSocketServer } from "ws";

const SECRET = "relay-test-secret";
const CREDENTIAL = `chm_${randomBytes(32).toString("base64url")}`;
const machineId = randomUUID();
const spaceId = randomUUID();
const otherSpaceId = randomUUID();

const sign = (claims: Parameters<typeof signRelayToken>[1], ttl = 600) => signRelayToken(SECRET, claims, ttl).token;
const peerToken = (scope: RelayScope[], space: string = spaceId, pin: { path?: string; version?: string } = {}) =>
  sign({ kind: "peer", sub: "user-1", mid: machineId, space, scope, ...pin });

function hasGo() {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

type Report = { event: string; machineId: string; connectionId: string; spaces?: RelayServing; events?: RelayEvent[] };
type RunReport = { running: string[]; ended: { id: string; reason: string; exitCode: number | null; output: string; outputTruncated: boolean }[] };

/** The API's side of a machine: its token, its Spaces, and the relay's reports. */
class StubApi {
  server: Server;
  url = "";
  assignments: { spaceId: string; root: string }[] = [];
  removed = false;
  reports: Report[] = [];
  runStarts: { id: string; command: string }[] = [];
  runReports: RunReport[] = [];
  private waiters: Array<{ match: (report: Report) => boolean; resolve: (report: Report) => void }> = [];
  private runWaiters: Array<{ after: number; resolve: (report: RunReport) => void }> = [];

  constructor(relayBase: () => string) {
    this.server = createServer(async (request, response) => {
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      const url = request.url ?? "";
      if (url.startsWith("/api/machines/relay/")) {
        const reported = verifyRelayCallbackToken(SECRET, request.headers[RELAY_CALLBACK_HEADER] as string | undefined);
        if (!reported) return send(401, { message: "unauthorized" });
        const report = { event: url.slice("/api/machines/relay/".length), machineId: reported, ...(await readJson(request)) } as Report;
        this.reports.push(report);
        for (const waiter of this.waiters.filter((item) => item.match(report))) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          waiter.resolve(report);
        }
        return report.event === "connected" && this.removed ? send(404, { message: "machine was removed" }) : send(200, { ok: true });
      }
      if (request.headers[MACHINE_CREDENTIAL_HEADER] !== CREDENTIAL) return send(401, { message: "invalid credential" });
      if (url === "/api/machines/token" && request.method === "POST") {
        const { token, expiresAt } = signRelayToken(SECRET, { kind: "machine", sub: machineId }, 600);
        return send(200, { token, expiresAt: new Date(expiresAt).toISOString(), relayUrl: relayMachineUrl(relayBase()) });
      }
      if (url === "/api/machines/spaces") return send(200, { spaces: this.assignments });
      if (url === "/api/machines/runs/sync" && request.method === "POST") {
        this.runReports.push((await readJson(request)) as unknown as RunReport);
        for (const waiter of this.runWaiters.filter((item) => item.after <= this.runReports.length - 1)) {
          this.runWaiters.splice(this.runWaiters.indexOf(waiter), 1);
          waiter.resolve(this.runReports[waiter.after] as RunReport);
        }
        return send(200, { start: this.runStarts.splice(0), stop: [] });
      }
      send(404, { message: "not found" });
    });
  }

  async listen() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  nextRun(after: number, timeoutMs = 20_000): Promise<RunReport> {
    const seen = this.runReports[after];
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the machine never synced its runs")), timeoutMs);
      this.runWaiters.push({ after, resolve: (report) => { clearTimeout(timer); resolve(report); } });
    });
  }

  next(match: (report: Report) => boolean, timeoutMs = 20_000): Promise<Report> {
    const seen = this.reports.find(match);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the relay never reported")), timeoutMs);
      this.waiters.push({ match, resolve: (report) => { clearTimeout(timer); resolve(report); } });
    });
  }
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

describe("machine tunnel through the relay", { skip: hasGo() ? false : "go is not installed" }, () => {
  let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
  let sandboxd: ChildProcess;
  let sandboxdExited: Promise<number | null>;
  let base: URL;
  let binary: string;
  let config: string;
  const api = new StubApi(() => base.toString());
  const work = mkdtempSync(join(tmpdir(), "cohub-relay-"));
  const root = join(work, "workspace");
  const otherRoot = join(work, "other");
  const large = randomBytes(3 * 1024 * 1024 + 17);

  function writeConfig(roots: string[], ports: number[] = []) {
    writeFileSync(`${config}.tmp`, JSON.stringify({ apiUrl: api.url, machineId, name: "test", credential: CREDENTIAL, roots, ports }));
    renameSync(`${config}.tmp`, config);
  }

  const sync = (before: number) => {
    void fetch(relayControlUrl(base.toString(), machineId, "sync"), {
      method: "POST",
      headers: { authorization: `Bearer ${sign({ kind: "control", sub: machineId })}` },
    });
    return api.next((report) => report.event === "serving" && api.reports.indexOf(report) >= before);
  };

  function startSandboxd() {
    const child = spawn(binary, ["--machine", "--config", config], { env: { ...process.env, HOME: work }, stdio: ["ignore", "pipe", "inherit"] });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    const connected = new Promise<void>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error(`sandboxd never connected to the relay:\n${output}`)), 30_000);
      child.stdout?.on("data", (data: Buffer) => {
        output += data;
        if (output.includes("relay tunnel connected")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on("exit", (code) => reject(new Error(`sandboxd exited with ${code}`)));
    });
    connected.catch(() => undefined);
    return { child, connected, exited };
  }

  before(async () => {
    mkdirSync(root, { recursive: true });
    mkdirSync(otherRoot, { recursive: true });
    writeFileSync(join(root, "hello.txt"), "hello relay world");
    writeFileSync(join(otherRoot, "private.txt"), "only for the other Space");
    writeFileSync(join(root, "large.bin"), large);
    binary = join(work, "sandboxd");
    execFileSync("go", ["build", "-o", binary, "."], { cwd: fileURLToPath(new URL("../../sandbox", import.meta.url)), stdio: "inherit" });

    await api.listen();
    worker = await unstable_startWorker({
      config: fileURLToPath(new URL("../wrangler.toml", import.meta.url)),
      bindings: { RELAY_TOKEN_SECRET: { type: "plain_text", value: SECRET }, API_URL: { type: "plain_text", value: api.url } },
      dev: { server: { port: 0 }, persist: false, inspector: false, logLevel: "none" },
    });
    base = await worker.url;

    api.assignments = [{ spaceId, root }, { spaceId: otherSpaceId, root: otherRoot }];
    config = join(work, "machine.json");
    writeConfig([root, otherRoot]);
    const started = startSandboxd();
    sandboxd = started.child;
    sandboxdExited = started.exited;
    await started.connected;
  });

  after(async () => {
    disconnectSandboxWsClient(spaceId);
    sandboxd?.kill("SIGTERM");
    await worker?.dispose();
    api.server.close();
    rmSync(work, { recursive: true, force: true });
  });

  const files = (path: string) => new URL(`/spaces/${spaceId}/files?path=${encodeURIComponent(path)}`, base);

  it("reports the connection, then the Spaces it serves", async () => {
    const connected = await api.next((report) => report.event === "connected");
    assert.equal(connected.machineId, machineId);
    const serving = await api.next((report) => report.event === "serving");
    assert.equal(serving.connectionId, connected.connectionId);
    assert.deepEqual(serving.spaces?.map((item) => item.spaceId).sort(), [spaceId, otherSpaceId].sort());
    assert.ok(serving.spaces?.every((item) => !item.error));
    assert.ok(api.reports.indexOf(connected) < api.reports.indexOf(serving));
  });

  it("reports file changes made on the machine", async () => {
    // The watcher reports its first scan once it watches; a change before that is part of the scan.
    await api.next((item) => item.event === "events");
    writeFileSync(join(root, "changed-on-machine.txt"), "edited locally");
    const report = await api.next((item) => item.event === "events" && Boolean(item.events?.some((event) => JSON.stringify(event.payload).includes("changed-on-machine.txt"))));
    const event = report.events?.find((item) => JSON.stringify(item.payload).includes("changed-on-machine.txt"));
    assert.equal(event?.space, spaceId);
    assert.equal(event?.type, "fs.changed");
  });

  it("serves a byte range with the headers of a file link", async () => {
    const response = await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${peerToken(["files:read"])}`, range: "bytes=6-10" } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 6-10/17");
    assert.equal(response.headers.get("content-security-policy"), "sandbox");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.match(response.headers.get("content-disposition") ?? "", /^attachment; filename="hello.txt"/);
    assert.equal(await response.text(), "relay");

    const preflight = await fetch(files("hello.txt"), { method: "OPTIONS", headers: { origin: "https://cohub.live", "access-control-request-headers": "range" } });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /range/);
  });

  it("streams a file larger than the stream window", async () => {
    const url = files("large.bin");
    url.searchParams.set("token", peerToken(["files:read"]));
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(large));
  });

  it("uploads a file", async () => {
    const response = await fetch(files("uploaded.txt"), {
      method: "PUT",
      headers: { authorization: `Bearer ${peerToken(["files:write"])}` },
      body: "written through the relay",
    });
    assert.equal(response.status, 200);
    const read = await fetch(files("uploaded.txt"), { headers: { authorization: `Bearer ${peerToken(["files:read"])}` } });
    assert.equal(await read.text(), "written through the relay");
  });

  it("keeps each Space to its own token", async () => {
    const other = new URL(`/spaces/${otherSpaceId}/files?path=private.txt`, base);
    assert.equal((await fetch(other, { headers: { authorization: `Bearer ${peerToken(["files:read"])}` } })).status, 403);
    const own = await fetch(other, { headers: { authorization: `Bearer ${peerToken(["files:read"], otherSpaceId)}` } });
    assert.equal(await own.text(), "only for the other Space");
    assert.equal((await fetch(files("private.txt"), { headers: { authorization: `Bearer ${peerToken(["files:read"])}` } })).status, 404);
  });

  it("isolates display scopes and enforces local opt-in even with a valid ticket", async () => {
    const endpoint = (action: string, id = machineId) => new URL(`/machines/${id}/display/${action}`, base);
    const read = peerToken(["display:read"], "");
    const write = peerToken(["display:input"], "");
    const headers = (token: string) => ({ authorization: `Bearer ${token}` });
    const input = (token: string) => fetch(endpoint("input"), { method: "POST", headers: headers(token), body: JSON.stringify({ type: "click", x: 0, y: 0 }) });
    assert.equal((await fetch(`${endpoint("snapshot")}?token=${read}`)).status, 401);
    for (const token of [write, peerToken(["display:read"]), peerToken(["folders:read"], "")]) {
      assert.equal((await fetch(endpoint("snapshot"), { headers: headers(token) })).status, 403);
    }
    assert.equal((await fetch(endpoint("snapshot", randomUUID()), { headers: headers(read) })).status, 403);
    assert.equal((await input(read)).status, 403);
    assert.equal((await fetch(endpoint("input"), { method: "OPTIONS" })).status, 204);
    for (const response of [await fetch(endpoint("snapshot"), { headers: headers(read) }), await input(write)]) {
      assert.equal(response.status, 403);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      assert.match(await response.text(), /Screen control is off/);
    }
  });

  it("bridges a live screen only for a ticket to this machine's screen", async () => {
    const live = (protocols: string[], id = machineId) => new Promise<{ status?: number; protocol?: string; message?: string }>((resolve, reject) => {
      const socket = new WebSocket(`ws://${base.host}/machines/${id}/display/live`, protocols);
      socket.on("unexpected-response", (_request, response) => { resolve({ status: response.statusCode }); socket.terminate(); });
      socket.on("message", (data) => { resolve({ protocol: socket.protocol, message: String(data) }); socket.close(); });
      socket.on("error", reject);
    });
    const offer = (token: string) => [DISPLAY_LIVE_PROTOCOL, `${DISPLAY_LIVE_TOKEN}${token}`];
    const ticket = peerToken(["display:read", "display:input"], "");
    assert.equal((await live([DISPLAY_LIVE_PROTOCOL])).status, 401);
    for (const token of [peerToken(["display:read"], ""), peerToken(["display:read", "display:input"])]) {
      assert.equal((await live(offer(token))).status, 403);
    }
    assert.equal((await live(offer(ticket), randomUUID())).status, 403);
    assert.deepEqual(await live(offer(ticket)), { protocol: DISPLAY_LIVE_PROTOCOL, message: JSON.stringify({ reason: "off", type: "closed" }) });
  });

  it("never serves the owner's mounts to a file link", async () => {
    const mount = join(work, ".cache", "cohub", "spaces", spaceId, "user-agents");
    mkdirSync(mount, { recursive: true });
    writeFileSync(join(mount, "secret.md"), "owner skill");
    const response = await fetch(files(join(mount, "secret.md")), { headers: { authorization: `Bearer ${peerToken(["files:read"])}` } });
    assert.equal(response.status, 403);
  });

  it("refuses requests the token does not allow", async () => {
    assert.equal((await fetch(files("hello.txt"))).status, 401);
    const otherSpace = peerToken(["files:read"], randomUUID());
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${otherSpace}` } })).status, 403);
    const readOnly = peerToken(["files:read"]);
    assert.equal((await fetch(files("x.txt"), { method: "PUT", headers: { authorization: `Bearer ${readOnly}` }, body: "x" })).status, 403);
    for (const kind of ["machine", "control"] as const) {
      const token = sign({ kind, sub: machineId });
      assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${token}` } })).status, 401);
    }
    const expired = sign({ kind: "peer", sub: "user-1", mid: machineId, space: spaceId, scope: ["files:read"] }, -1);
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${expired}` } })).status, 401);
    const control = relayControlUrl(base.toString(), machineId, "sync");
    assert.equal((await fetch(control, { method: "POST", headers: { authorization: `Bearer ${peerToken(["session"])}` } })).status, 401);
    const otherMachine = sign({ kind: "control", sub: randomUUID() });
    assert.equal((await fetch(control, { method: "POST", headers: { authorization: `Bearer ${otherMachine}` } })).status, 401);
  });

  it("bridges an agent session", async () => {
    const wsUrl = `ws://${base.host}/spaces/${spaceId}/session`;
    await startSandboxWsClient({ spaceId, wsUrl, identity: "relay-test", headers: { authorization: `Bearer ${peerToken(["session"])}` } });
    const connection = await waitForSandboxConnection(spaceId, 15_000);
    const target = { spaceId, sandboxId: connection.sandboxId };

    const stat = await connection.request("fs.stat", { path: "hello.txt" }, target);
    assert.equal(stat.exists, true);
    assert.equal(stat.size, 17);

    const output: string[] = [];
    const run = await connection.request("process.start", { argv: ["sh", "-c", "printf through-the-tunnel"] }, {
      ...target,
      onEvent: (event) => {
        if (event.type === "stdout") output.push(event.chunk);
      },
    });
    assert.equal(run.exitCode, 0);
    assert.match(output.join(""), /through-the-tunnel/);
  });

  it("binds a link to one file version", async () => {
    const connection = await waitForSandboxConnection(spaceId, 15_000);
    const target = { spaceId, sandboxId: connection.sandboxId };
    await connection.request("fs.write", { path: "pinned.txt", content: "first" }, target);
    const { readVersion } = await connection.request("fs.stat", { path: "pinned.txt" }, target);
    assert.ok(readVersion);
    const link = files("pinned.txt");
    link.searchParams.set("token", peerToken(["files:read"], spaceId, { path: "pinned.txt", version: readVersion }));
    assert.equal(await (await fetch(link)).text(), "first");
    assert.equal((await fetch(`${files("hello.txt")}&token=${link.searchParams.get("token")}`)).status, 403);

    await connection.request("fs.write", { path: "pinned.txt", content: "second, longer" }, target);
    assert.equal((await fetch(link)).status, 412);
  });

  it("carries session messages larger than the stream window", async () => {
    const connection = await waitForSandboxConnection(spaceId, 15_000);
    const target = { spaceId, sandboxId: connection.sandboxId };
    const content = "x".repeat(6 * 1024 * 1024);
    await connection.request("fs.write", { path: "big.txt", content }, target);
    const stat = await connection.request("fs.stat", { path: "big.txt" }, target);
    assert.equal(stat.size, content.length);
  });

  it("serves the Spaces Cohub assigns after a sync", async () => {
    const missing = join(otherRoot, "missing");
    api.assignments = [{ spaceId, root }, { spaceId: otherSpaceId, root: missing }];
    const before = api.reports.length;
    const response = await fetch(relayControlUrl(base.toString(), machineId, "sync"), {
      method: "POST",
      headers: { authorization: `Bearer ${sign({ kind: "control", sub: machineId })}` },
    });
    assert.deepEqual(await response.json(), { ok: true, online: true });
    const serving = await api.next((report) => report.event === "serving" && api.reports.indexOf(report) >= before);
    assert.match(serving.spaces?.find((item) => item.spaceId === otherSpaceId)?.error ?? "", /does not exist/);
    assert.equal(serving.spaces?.find((item) => item.spaceId === spaceId)?.error, undefined);
    const other = new URL(`/spaces/${otherSpaceId}/files?path=private.txt`, base);
    assert.equal((await fetch(other, { headers: { authorization: `Bearer ${peerToken(["files:read"], otherSpaceId)}` } })).status, 404);
  });

  it("serves a folder only once this computer allows it", async () => {
    const outside = join(work, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "notes.txt"), "allowed later");
    api.assignments = [{ spaceId, root }, { spaceId: otherSpaceId, root: outside }];
    const refused = await sync(api.reports.length);
    assert.match(refused.spaces?.find((item) => item.spaceId === otherSpaceId)?.error ?? "", /not a folder this computer allows/);
    const notes = new URL(`/spaces/${otherSpaceId}/files?path=notes.txt`, base);
    const read = () => fetch(notes, { headers: { authorization: `Bearer ${peerToken(["files:read"], otherSpaceId)}` } });
    assert.equal((await read()).status, 404);

    const before = api.reports.length;
    writeConfig([root, otherRoot, outside]);
    const allowed = await api.next((report) => report.event === "serving" && api.reports.indexOf(report) >= before);
    assert.equal(allowed.spaces?.find((item) => item.spaceId === otherSpaceId)?.error, undefined);
    assert.equal(await (await read()).text(), "allowed later");
  });

  it("lets only the owner's settings token allow a folder, which is then served at once", async () => {
    const picked = join(work, "picked");
    mkdirSync(join(picked, "inside"), { recursive: true });
    const settings = new URL(`/machines/${machineId}/settings`, base);
    const change = (token: string, body: unknown) => fetch(settings, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    for (const token of [peerToken(["settings:write"]), peerToken(["folders:browse"], ""), peerToken(["settings:write", "folders:read"], ""), sign({ kind: "peer", sub: "user-1", mid: randomUUID(), space: "", scope: ["settings:write"] })]) {
      assert.equal((await change(token, { allowFolder: picked })).status, 403);
    }

    api.assignments = [{ spaceId, root }, { spaceId: otherSpaceId, root: picked }];
    const refused = await sync(api.reports.length);
    assert.ok(refused.spaces?.find((item) => item.spaceId === otherSpaceId)?.error);
    const before = api.reports.length;
    const owner = peerToken(["settings:write"], "");
    assert.deepEqual(await (await change(owner, { allowFolder: picked })).json(), { ports: [], folder: picked });
    const allowed = await api.next((report) => report.event === "serving" && api.reports.indexOf(report) >= before);
    assert.equal(allowed.spaces?.find((item) => item.spaceId === otherSpaceId)?.error, undefined);
    assert.equal((await change(owner, { allowFolder: join(work, "gone") })).status, 422);
    assert.deepEqual(await (await change(owner, { allowPort: 5173 })).json(), { ports: [5173] });

    const browse = new URL(`/machines/${machineId}/folders`, base);
    browse.searchParams.set("path", work);
    const listing = await fetch(browse, { headers: { authorization: `Bearer ${peerToken(["folders:browse", "folders:read"], "")}` } });
    assert.ok(((await listing.json()) as { folders: { name: string }[] }).folders.some((folder) => folder.name === "picked"));
  });

  it("opens an allowed port to anyone at its address, like any tunnel", async () => {
    let release = () => {};
    const site = createServer(async (request, response) => {
      if (request.url === "/gzip") {
        const packed = gzipSync("packed");
        response.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip", "content-length": packed.length });
        return void response.end(packed);
      }
      if (request.url === "/stream") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write("data: 1\n\n");
        release = () => response.end("data: 2\n\n");
        return;
      }
      if (request.url === "/file" || request.url === "/broken") {
        response.writeHead(200, { "content-length": 10 });
        if (request.url === "/file") return void response.end("0123456789");
        response.write("01234");
        return void setTimeout(() => request.socket.destroy(), 200);
      }
      const hash = createHash("sha256");
      let size = 0;
      for await (const chunk of request) {
        hash.update(chunk);
        size += chunk.length;
      }
      response.writeHead(request.method === "DELETE" ? 204 : 201, {
        "set-cookie": ["app=1; Domain=example.org; Path=/", "theme=dark"], "clear-site-data": "\"cookies\"", "x-app": "yes",
      });
      const { host, origin, cookie, authorization } = request.headers;
      response.end(JSON.stringify({ method: request.method, url: request.url, host, origin, cookie, authorization, forwarded: request.headers["x-forwarded-host"], size, sha: hash.digest("hex") }));
    });
    const sockets = new WebSocketServer({ server: site, handleProtocols: (offered) => offered.has("second") ? "second" : false });
    sockets.on("connection", (socket, request) => {
      socket.send(`${request.headers.host} ${request.url} ${request.headers.origin} ${request.headers.cookie}`);
      socket.on("message", (data, binary) => String(data) === "bye" ? socket.close(4321, "done") : socket.send(data, { binary }));
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    const port = (site.address() as AddressInfo).port;
    writeConfig([root, otherRoot], [port]);

    const list = async (scope: RelayScope = "ports:public") => fetch(new URL(`/machines/${machineId}/ports`, base), { headers: { authorization: `Bearer ${peerToken([scope], "")}` } });
    const [address] = (await (await list()).json()) as { port: number; label: string }[];
    assert.ok(address);
    assert.deepEqual([address.port, /^[a-z0-9]{10}$/.test(address.label)], [port, true]);
    const host = `${address.label}.localhost:${base.port}`;
    const origin = `http://${host}`;
    const cookie = "mine=2";
    try {
      assert.equal((await list("files:read")).status, 401);
      for (const other of ["aaaaaaaaaa", `${address.label}-more`, `more.${address.label}`]) {
        assert.equal((await worker.fetch(`http://${other}.localhost:${base.port}/`)).status, 404, other);
      }
      assert.equal((await worker.fetch(`${origin}/`)).status, 201, "the address is all a visitor needs");

      const upload = await worker.fetch(`${origin}/api/fs/list?x=a%2Fb`, { method: "POST", headers: { cookie, origin, authorization: "app-token" }, body: large });
      assert.equal(upload.status, 201);
      assert.deepEqual(await upload.json(), {
        method: "POST", url: "/api/fs/list?x=a%2Fb", host, origin, cookie: "mine=2", authorization: "app-token",
        forwarded: host, size: large.length, sha: createHash("sha256").update(large).digest("hex"),
      });
      assert.deepEqual(upload.headers.getSetCookie(), ["app=1; Path=/", "theme=dark"]);
      assert.deepEqual([upload.headers.get("x-app"), upload.headers.get("clear-site-data"), upload.headers.get("content-security-policy")], ["yes", null, null]);
      for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS", "PROPFIND"]) {
        assert.equal((await worker.fetch(`${origin}/`, { method, headers: { cookie } })).status, method === "DELETE" ? 204 : 201, method);
      }
      const foreign = await worker.fetch(`${origin}/`, { method: "POST", headers: { origin: "https://other.test", "sec-fetch-site": "cross-site" } });
      assert.equal(((await foreign.json()) as { origin: string }).origin, "https://other.test", "the app decides about other sites");

      const packed = await new Promise<Buffer>((resolve, reject) => {
        get({ host: base.hostname, port: base.port, path: "/gzip", headers: { host, cookie, "accept-encoding": "gzip" } }, async (response) => {
          assert.equal(response.headers["content-encoding"], "gzip");
          resolve(Buffer.concat(await response.toArray()));
        }).on("error", reject);
      });
      assert.deepEqual(packed, gzipSync("packed"));
      const length = (path: string, method = "GET") => new Promise<{ announced?: string; received: number; complete: boolean }>((resolve, reject) => {
        httpRequest({ host: base.hostname, port: base.port, path, method, headers: { host } }, async (response) => {
          let received = 0;
          await (async () => { for await (const chunk of response) received += (chunk as Buffer).length; })().catch(() => undefined);
          resolve({ announced: response.headers["content-length"], received, complete: response.complete });
        }).on("error", reject).end();
      });
      assert.deepEqual(await length("/file"), { announced: "10", received: 10, complete: true });
      assert.deepEqual(await length("/file", "HEAD"), { announced: "10", received: 0, complete: true });
      assert.deepEqual(await length("/broken"), { announced: "10", received: 5, complete: false });
      const events = ((await worker.fetch(`${origin}/stream`, { headers: { cookie } })).body as ReadableStream<Uint8Array>).getReader();
      assert.equal(Buffer.from((await events.read()).value as Uint8Array).toString(), "data: 1\n\n");
      release();
      assert.equal(Buffer.from((await events.read()).value as Uint8Array).toString(), "data: 2\n\n");

      const dial = (headers: Record<string, string>) => new WebSocket(`ws://${base.host}/live?q=1`, ["first", "second"], { headers: { host, ...headers } });
      const refused = async (socket: WebSocket) => {
        const [, response] = (await once(socket, "unexpected-response")) as [unknown, IncomingMessage];
        response.resume();
        socket.on("error", () => undefined).terminate();
        return response.statusCode;
      };
      const outside = dial({ origin: "https://other.test" });
      assert.match(String((await once(outside, "message"))[0]), /https:\/\/other\.test undefined$/);
      outside.close();
      const socket = dial({ cookie, origin });
      const inbox: [string, boolean][] = [];
      const message = async () => {
        while (!inbox.length) await once(socket, "message");
        return inbox.shift();
      };
      socket.on("message", (data, binary) => inbox.push([data.toString(), binary]));
      await once(socket, "open");
      assert.equal(socket.protocol, "second");
      assert.deepEqual(await message(), [`${host} /live?q=1 ${origin} mine=2`, false]);
      socket.send("text");
      assert.deepEqual(await message(), ["text", false]);
      socket.send(Buffer.from("bytes"));
      assert.deepEqual(await message(), ["bytes", true]);
      socket.send("bye");
      const [code, reason] = (await once(socket, "close")) as [number, Buffer];
      assert.deepEqual([code, reason.toString()], [4321, "done"]);

      const cut = dial({ cookie, origin });
      await once(cut, "open");
      // The local Worker runtime is slow to end the connection of a socket that never sent anything, a session's too.
      cut.send("text");
      await once(cut, "message");
      const live = (await worker.fetch(`${origin}/stream`, { headers: { cookie } })).body as ReadableStream<Uint8Array>;
      writeConfig([root, otherRoot]);
      await once(cut, "close");
      await assert.rejects(live.pipeTo(new WritableStream()));
      assert.equal((await worker.fetch(`${origin}/`, { headers: { cookie } })).status, 403);
      assert.equal(await refused(dial({ cookie, origin })), 502);
      assert.deepEqual(await (await list()).json(), []);
      writeConfig([root, otherRoot], [port]);
      assert.deepEqual(await (await list()).json(), [address], "a port keeps its address");
      assert.equal((await worker.fetch(`${origin}/`)).status, 201);
    } finally {
      release();
      sockets.close();
      site.closeAllConnections();
      site.close();
    }
  });

  it("streams a pinned machine transfer without Space access or overwrite", async () => {
    const url = new URL(`/machines/${machineId}/transfer`, base);
    const path = "~/workspace/文 档 #1.bin";
    const read = peerToken(["transfer:read"], "", { path });
    const write = peerToken(["transfer:write"], "", { path });
    const send = (token: string, body?: Uint8Array<ArrayBuffer>, target = url) => fetch(target, {
      method: body ? "PUT" : "GET", headers: { authorization: `Bearer ${token}`, ...(body ? { "x-transfer-size": String(body.length) } : {}) }, body,
    });
    assert.equal((await send(write)).status, 403);
    assert.equal((await send(read, new Uint8Array())).status, 403);
    assert.equal((await send(peerToken(["transfer:read"], ""))).status, 403);
    assert.equal((await send(peerToken(["files:read"], "", { path }))).status, 403);
    assert.equal((await send(peerToken(["transfer:read"], spaceId, { path }))).status, 403);
    assert.equal((await send(read, undefined, new URL(`${url}?path=/another`))).status, 403);
    assert.equal((await send(read, undefined, files("hello.txt"))).status, 403);
    assert.equal((await send(write, large)).status, 204);
    assert.equal((await send(write, new Uint8Array())).status, 409);
    const file = await send(read);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("x-transfer-size"), String(large.byteLength));
    assert.equal(file.headers.get("content-disposition"), "attachment");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), large);
  });

  it("lists the folders the machine allows, only for a token for the machine", async () => {
    mkdirSync(join(root, "nested"), { recursive: true });
    const url = new URL(`/machines/${machineId}/folders`, base);
    const list = (token: string, path?: string) => {
      const target = new URL(url);
      if (path) target.searchParams.set("path", path);
      return fetch(target, { headers: { authorization: `Bearer ${token}` } });
    };
    const machineToken = sign({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["folders:read"] });
    const top = (await (await list(machineToken)).json()) as { folders: { path: string }[] };
    assert.ok(top.folders.some((folder) => folder.path === root));
    const inside = (await (await list(machineToken, root)).json()) as { folders: { name: string }[] };
    assert.ok(inside.folders.some((folder) => folder.name === "nested"));
    assert.equal((await list(machineToken, work)).status, 403);
    assert.equal((await list(peerToken(["files:read"]))).status, 403);
    assert.equal((await list(sign({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["files:read"] }))).status, 403);
    assert.equal((await fetch(new URL(`/spaces/${spaceId}/files?path=hello.txt`, base), { headers: { authorization: `Bearer ${machineToken}` } })).status, 403);
  });

  it("makes the machine dial again when Cohub asks it to reconnect", async () => {
    const before = api.reports.length;
    const connectionId = api.reports.filter((report) => report.event === "connected").at(-1)?.connectionId;
    assert.ok(connectionId);
    const response = await fetch(relayControlUrl(base.toString(), machineId, "reconnect"), {
      method: "POST",
      headers: { authorization: `Bearer ${sign({ kind: "control", sub: machineId })}` },
    });
    assert.equal(response.status, 200);
    const after = (report: Report) => api.reports.indexOf(report) >= before;
    assert.equal((await api.next((report) => report.event === "disconnected" && after(report))).connectionId, connectionId);
    const again = await api.next((report) => report.event === "connected" && after(report));
    assert.notEqual(again.connectionId, connectionId);
    await api.next((report) => report.event === "serving" && report.connectionId === again.connectionId);
  });

  it("runs a command on the machine and streams its output to the run's token", async () => {
    const control = (action: "runs") => fetch(relayControlUrl(base.toString(), machineId, action), {
      method: "POST",
      headers: { authorization: `Bearer ${sign({ kind: "control", sub: machineId })}` },
    });
    const runId = randomUUID();
    api.runStarts.push({ id: runId, command: "sleep 1; printf 'first\\n'; sleep 1; printf 'second\\n'" });
    const beforeStart = api.runReports.length;
    assert.deepEqual(await (await control("runs")).json(), { ok: true, online: true });
    await api.nextRun(beforeStart);

    let running = api.runReports.at(-1);
    for (let attempt = 0; attempt < 50 && !running?.running.includes(runId); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const at = api.runReports.length;
      await control("runs");
      running = await api.nextRun(at);
    }
    assert.ok(running?.running.includes(runId));

    const output = (offset: number) => `${relayRunOutputUrl(base.toString(), machineId, runId)}?offset=${offset}`;
    const token = sign({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["runs:read"], run: runId });
    const live = await fetch(output(0), { headers: { authorization: `Bearer ${token}` } });
    assert.equal(live.status, 200);
    assert.equal(live.headers.get(MACHINE_RUN_STATE_HEADER), "running");
    assert.equal(live.headers.get("content-type"), "application/octet-stream");
    assert.equal(live.headers.get("cache-control"), "no-store, no-transform");
    assert.equal(live.headers.get("x-content-type-options"), "nosniff");
    assert.equal(live.headers.get("access-control-allow-origin"), "*");
    assert.equal(live.headers.get("access-control-expose-headers"), MACHINE_RUN_STATE_HEADER);
    assert.equal(await live.text(), "first\nsecond\n");

    const ended = await api.nextRun(api.runReports.length - 1);
    const run = ended.ended.find((end) => end.id === runId);
    assert.deepEqual([run?.reason, run?.exitCode, run?.output, run?.outputTruncated], ["exited", 0, "first\nsecond\n", false]);

    const replay = await fetch(output(0), { headers: { authorization: `Bearer ${token}` } });
    assert.equal(replay.headers.get(MACHINE_RUN_STATE_HEADER), "ended");
    assert.equal(await replay.text(), "first\nsecond\n");
    const rest = await fetch(output(6), { headers: { authorization: `Bearer ${token}` } });
    assert.equal(rest.headers.get(MACHINE_RUN_STATE_HEADER), "ended");
    assert.equal(await rest.text(), "second\n");
  });

  it("serves a run's output only to a token for that run", async () => {
    const runId = randomUUID();
    const url = relayRunOutputUrl(base.toString(), machineId, runId);
    const token = (claims: Parameters<typeof sign>[0]) => sign(claims);
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "machine", sub: machineId })}` } })).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["runs:read"] })}` } })).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["runs:read"], run: randomUUID() })}` } })).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: randomUUID(), space: "", scope: ["runs:read"], run: runId })}` } })).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: machineId, space: spaceId, scope: ["runs:read"], run: runId })}` } })).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["files:read"], run: runId })}` } })).status, 403);
    assert.equal((await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token({ kind: "peer", sub: "user-1", mid: machineId, space: "", scope: ["runs:read"], run: runId })}` } })).status, 405);

    const preflight = await fetch(url, { method: "OPTIONS", headers: { origin: "https://cohub.live", "access-control-request-headers": "authorization" } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET");
    assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /authorization/);
    assert.equal(preflight.headers.get("access-control-expose-headers"), MACHINE_RUN_STATE_HEADER);
  });

  it("reports a disconnect", async () => {
    const connectionId = api.reports.filter((report) => report.event === "connected").at(-1)?.connectionId;
    const before = api.reports.length;
    disconnectSandboxWsClient(spaceId);
    sandboxd.kill("SIGTERM");
    const disconnected = await api.next((report) => report.event === "disconnected" && api.reports.indexOf(report) >= before);
    assert.equal(disconnected.connectionId, connectionId);
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${peerToken(["files:read"])}` } })).status, 503);
  });

  it("drops a machine Cohub no longer knows", async () => {
    // The next one refuses to start while this one still holds the machine's lock.
    await sandboxdExited;
    api.removed = true;
    const { child, exited } = startSandboxd();
    sandboxd = child;
    assert.equal(await exited, 3);
  });
});
