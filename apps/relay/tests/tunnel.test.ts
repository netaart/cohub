import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RELAY_AUDIENCE, type RelayScope } from "@cohub/protocol/relay";
import { disconnectSandboxWsClient, startSandboxWsClient, waitForSandboxConnection } from "@cohub/sandbox-client";
import { SignJWT } from "jose";
import { unstable_startWorker } from "wrangler";

const SECRET = "relay-test-secret";
const key = new TextEncoder().encode(SECRET);
const machineId = randomUUID();
const spaceId = randomUUID();
const otherSpaceId = randomUUID();

function sign(claims: Record<string, unknown>, expiresIn = "10m") {
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setAudience(RELAY_AUDIENCE).setExpirationTime(expiresIn).sign(key);
}

const machineToken = () => sign({ kind: "machine", sub: machineId });
const peerToken = (scope: RelayScope[], space = spaceId, pin: { path?: string; version?: string } = {}) =>
  sign({ kind: "peer", sub: "user-1", mid: machineId, space, scope, ...pin });

function hasGo() {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("machine tunnel through the relay", { skip: hasGo() ? false : "go is not installed" }, () => {
  let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
  let sandboxd: ChildProcess;
  let base: URL;
  const work = mkdtempSync(join(tmpdir(), "cohub-relay-"));
  const root = join(work, "workspace");
  const otherRoot = join(work, "other");
  const large = randomBytes(3 * 1024 * 1024 + 17);

  before(async () => {
    mkdirSync(root, { recursive: true });
    mkdirSync(otherRoot, { recursive: true });
    writeFileSync(join(root, "hello.txt"), "hello relay world");
    writeFileSync(join(otherRoot, "private.txt"), "only for the other Space");
    writeFileSync(join(root, "large.bin"), large);
    const binary = join(work, "sandboxd");
    execFileSync("go", ["build", "-o", binary, "."], { cwd: fileURLToPath(new URL("../../sandbox", import.meta.url)), stdio: "inherit" });

    worker = await unstable_startWorker({
      config: fileURLToPath(new URL("../wrangler.toml", import.meta.url)),
      bindings: { RELAY_TOKEN_SECRET: { type: "plain_text", value: SECRET } },
      dev: { server: { port: 0 }, inspector: false, logLevel: "none" },
    });
    base = await worker.url;

    const config = join(work, "machine.json");
    writeFileSync(
      config,
      JSON.stringify({ relayUrl: `ws://${base.host}/machine`, spaces: [{ spaceId, root }, { spaceId: otherSpaceId, root: otherRoot }] }),
    );
    sandboxd = spawn(binary, ["--machine", "--config", config], {
      env: { ...process.env, HOME: work, COHUB_RELAY_TOKEN: await machineToken() },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("sandboxd never connected to the relay")), 30_000);
      sandboxd.stdout?.on("data", (data: Buffer) => {
        if (data.toString().includes("relay tunnel connected")) {
          clearTimeout(timer);
          resolve();
        }
      });
      sandboxd.on("exit", (code) => reject(new Error(`sandboxd exited with ${code}`)));
    });
  });

  after(async () => {
    disconnectSandboxWsClient(spaceId);
    sandboxd?.kill("SIGTERM");
    await worker?.dispose();
    rmSync(work, { recursive: true, force: true });
  });

  const files = (path: string) => new URL(`/spaces/${spaceId}/files?path=${encodeURIComponent(path)}`, base);

  it("serves a byte range", async () => {
    const response = await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${await peerToken(["files:read"])}`, range: "bytes=6-10" } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 6-10/17");
    assert.equal(await response.text(), "relay");
  });

  it("streams a file larger than the stream window", async () => {
    const url = files("large.bin");
    url.searchParams.set("token", await peerToken(["files:read"]));
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(large));
  });

  it("uploads a file", async () => {
    const response = await fetch(files("uploaded.txt"), {
      method: "PUT",
      headers: { authorization: `Bearer ${await peerToken(["files:write"])}` },
      body: "written through the relay",
    });
    assert.equal(response.status, 200);
    const read = await fetch(files("uploaded.txt"), { headers: { authorization: `Bearer ${await peerToken(["files:read"])}` } });
    assert.equal(await read.text(), "written through the relay");
  });

  it("keeps each Space to its own token", async () => {
    const other = new URL(`/spaces/${otherSpaceId}/files?path=private.txt`, base);
    assert.equal((await fetch(other, { headers: { authorization: `Bearer ${await peerToken(["files:read"])}` } })).status, 403);
    const own = await fetch(other, { headers: { authorization: `Bearer ${await peerToken(["files:read"], otherSpaceId)}` } });
    assert.equal(await own.text(), "only for the other Space");
    assert.equal((await fetch(files("private.txt"), { headers: { authorization: `Bearer ${await peerToken(["files:read"])}` } })).status, 404);
  });

  it("never serves the owner's mounts to a file link", async () => {
    const mount = join(work, ".cache", "cohub", "spaces", spaceId, "user-agents");
    mkdirSync(mount, { recursive: true });
    writeFileSync(join(mount, "secret.md"), "owner skill");
    const response = await fetch(files(join(mount, "secret.md")), { headers: { authorization: `Bearer ${await peerToken(["files:read"])}` } });
    assert.equal(response.status, 403);
  });

  it("refuses requests the token does not allow", async () => {
    assert.equal((await fetch(files("hello.txt"))).status, 401);
    const otherSpace = await peerToken(["files:read"], randomUUID());
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${otherSpace}` } })).status, 403);
    const readOnly = await peerToken(["files:read"]);
    assert.equal((await fetch(files("x.txt"), { method: "PUT", headers: { authorization: `Bearer ${readOnly}` }, body: "x" })).status, 403);
    const machine = await machineToken();
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${machine}` } })).status, 401);
    const expired = await sign({ kind: "peer", sub: "user-1", mid: machineId, space: spaceId, scope: ["files:read"] }, "-1s");
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${expired}` } })).status, 401);
  });

  it("bridges an agent session", async () => {
    const wsUrl = `ws://${base.host}/spaces/${spaceId}/session`;
    await startSandboxWsClient({ spaceId, wsUrl, identity: "relay-test", headers: { authorization: `Bearer ${await peerToken(["session"])}` } });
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
    const wsUrl = `ws://${base.host}/spaces/${spaceId}/session`;
    await startSandboxWsClient({ spaceId, wsUrl, identity: "relay-test", headers: { authorization: `Bearer ${await peerToken(["session"])}` } });
    const connection = await waitForSandboxConnection(spaceId, 15_000);
    const target = { spaceId, sandboxId: connection.sandboxId };
    await connection.request("fs.write", { path: "pinned.txt", content: "first" }, target);
    const { readVersion } = await connection.request("fs.stat", { path: "pinned.txt" }, target);
    assert.ok(readVersion);
    const link = files("pinned.txt");
    link.searchParams.set("token", await peerToken(["files:read"], spaceId, { path: "pinned.txt", version: readVersion }));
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

  it("reports an offline machine", async () => {
    const offline = await sign({ kind: "peer", sub: "user-1", mid: randomUUID(), space: spaceId, scope: ["files:read"] });
    assert.equal((await fetch(files("hello.txt"), { headers: { authorization: `Bearer ${offline}` } })).status, 503);
  });
});
