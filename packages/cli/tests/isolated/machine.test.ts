import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Command } from "commander";

const home = mkdtempSync(join(tmpdir(), "cohub-machine-"));
process.env.HOME = home;
process.env.COHUB_BASE_URL = "https://cohub-machine-test.invalid";
process.env.COHUB_EXECUTION_TOKEN = "test-token";
const fakeSandboxd = join(home, "sandboxd");
writeFileSync(fakeSandboxd, "#!/usr/bin/env node\nprocess.stdout.write('{\"level\":\"INFO\",\"msg\":\"relay tunnel connected\"}\\n');\nsetInterval(() => {}, 60_000);\n");
chmodSync(fakeSandboxd, 0o755);
process.env.COHUB_SANDBOXD_BIN = fakeSandboxd;
after(() => rmSync(home, { recursive: true, force: true }));

const { registerMachine } = await import("../../src/commands/machine.js");
const { machineConfigPath, runningMachinePid } = await import("../../src/machine/local.js");
const { machineBasename, normalizeMachineRoot } = await import("../../src/machine/root.js");

type Request = { method: string; path: string; body: unknown; credential: string | null; authorization: string | null };
const requests: Request[] = [];
const me = { id: "me", username: "me", displayName: "Me", avatarUrl: null };
const bob = { id: "u-bob", username: "bob", displayName: "Bob", avatarUrl: null };
const served: Array<{ id: string; name: string; root: string; owner: typeof me; status: string; error: null }> = [];
const grants: Array<{ user: typeof bob; createdAt: string }> = [];
const runs = [
  { id: "run-1", command: "nvidia-smi", user: bob, status: "running", exitCode: null, createdAt: "2026-12-17T00:00:00.000Z", finishedAt: null },
  { id: "run-0", command: "make", user: me, status: "exited", exitCode: 0, createdAt: "2026-12-16T00:00:00.000Z", finishedAt: "2026-12-16T00:01:00.000Z" },
];
const machine = { id: "m-1", name: "studio", hostname: "studio", os: "linux", arch: "x64", version: null, online: true, lastSeenAt: null, createdAt: "2026-12-17T00:00:00.000Z", grants, runs };
const gpu = { ...machine, id: "m-2", name: "alice/gpu", hostname: "gpu", owner: { id: "u-alice", username: "alice", displayName: "Alice", avatarUrl: null }, spaces: [], runs: [], sharedAt: "2026-12-17T00:00:00.000Z" };
const machines = () => ({ machines: [{ ...machine, spaces: served }], shared: [gpu] });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = (init?.method ?? "GET").toUpperCase();
  const headers = new Headers(init?.headers);
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body, credential: headers.get("x-machine-credential"), authorization: headers.get("authorization") });
  const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  if (method === "POST" && url.pathname.endsWith("/runtime/chats/import")) return json({ accepted: true }, 202);
  if (method === "POST" && url.pathname === "/api/me/machines/pairings") return json({ code: "ABCD-EFGH-JKMN", expiresAt: "2026-12-17T00:10:00.000Z" }, 201);
  if (method === "POST" && url.pathname === "/api/machines/enroll") return json({ machine: { id: "m-1", name: "studio" }, credential: "chm_secret" }, 201);
  if (method === "GET" && url.pathname === "/api/me/machines/discover") return json({ machines: [{ name: "studio", online: true }, { name: "alice/gpu", online: false }] });
  if (method === "GET" && url.pathname === "/api/me/machines") return json(machines());
  if (method === "GET" && url.pathname === "/api/me") return json({ uuid: me.id, profile: {}, email: null });
  if (method === "POST" && url.pathname === "/api/me/machines/studio/grants") {
    grants.push({ user: bob, createdAt: "2026-12-17T00:00:00.000Z" });
    return json(machines());
  }
  if (method === "DELETE" && url.pathname === "/api/me/machines/studio/grants/u-bob") {
    grants.length = 0;
    return json(machines());
  }
  if (method === "DELETE" && url.pathname === "/api/me/machines/shared/alice%2Fgpu") return json({ machines: [{ ...machine, spaces: served }], shared: [] });
  if (method === "PUT" && url.pathname === "/api/me/machines/alice%2Fgpu/spaces/space-1") return json(machines());
  if (method === "POST" && url.pathname === "/api/spaces") {
    if (body.machine && !served.some((item) => item.root === body.machine.root)) {
      served.push({ id: "space-1", name: body.name, root: body.machine.root, owner: me, status: "offline", error: null });
    }
    return json({ space: { id: "space-1", name: body.name }, taskRunId: null }, 201);
  }
  if (method === "GET" && url.pathname === "/api/spaces") return json({ items: [], pageInfo: { nextCursor: null, hasMore: false } });
  if (method === "PUT" && url.pathname === "/api/me/machines/studio/folders") return json({ path: body.path });
  if (url.pathname === "/api/me/machines/studio/ports/3000") return json({ ports: [] });
  if (method === "GET" && url.pathname === "/api/me/machines/studio/folders") {
    const path = url.searchParams.get("path");
    return json(path ? { path, parent: null, folders: [{ name: "site", path: `${path}/site` }] } : { path: null, parent: null, folders: [{ name: "/srv/projects", path: "/srv/projects" }] });
  }
  if (method === "POST" && url.pathname === "/api/me/machines/studio/runs") return json({ taskRunId: "6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f" }, 201);
  if (method === "GET" && url.pathname === "/api/me/machines/runs/6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f/output") {
    return json({ url: "https://relay.test/machines/m-1/runs/6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f/output", token: "run-token", expiresAt: new Date(Date.now() + 600_000).toISOString(), state: "running", output: "" });
  }
  if (method === "GET" && url.pathname === "/machines/m-1/runs/6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f/output") {
    // The first stream drops after one chunk; the second resumes from where it stopped.
    if (url.searchParams.get("offset") === "0") {
      const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode("training\n")); controller.close(); } });
      return new Response(body, { headers: { "x-cohub-run-state": "running" } });
    }
    return new Response("loss: 0.1\n", { headers: { "x-cohub-run-state": "ended" } });
  }
  if (method === "GET" && url.pathname === "/api/tasks/6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f") {
    return json({ run: { id: "6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f", status: "completed", result: { exitCode: 3, output: "loss: 0.1\n", durationMs: 1200, termination: { reason: "exited", exitCode: 3 } } }, progress: null });
  }
  if (method === "PUT" && url.pathname === "/api/me/machines/studio/spaces/space-1") {
    served.push({ id: "space-1", name: "project", root: body.root, owner: me, status: "offline", error: null });
    return json(machines());
  }
  return json({ message: `unexpected ${method} ${url.pathname}` }, 404);
}) as typeof fetch;

async function run(...argv: string[]) {
  const program = new Command("cohub").exitOverride();
  registerMachine(program);
  return capture(() => program.parseAsync(["node", "cohub", "machine", ...argv]));
}

async function capture(command: () => Promise<unknown>) {
  const output: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  // The test runner reports over stdout in bytes; only the command's text is captured.
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
    if (typeof chunk !== "string") return write(chunk, ...rest);
    output.push(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    await command();
  } finally {
    process.stdout.write = write;
  }
  return output.join("");
}

test("up pairs a signed-in computer, keeps its credential private, and serves in the background", async () => {
  const allowed = join(home, "allowed");
  mkdirSync(allowed);
  const output = await run("up", "--detach", "--yes", "--allow-root", allowed);
  assert.match(output, /Paired as studio/);
  const pairing = requests.find((request) => request.path === "/api/machines/enroll");
  assert.equal(pairing?.body && (pairing.body as { code: string }).code, "ABCD-EFGH-JKMN");
  assert.equal(pairing?.authorization, null);

  const config = JSON.parse(readFileSync(machineConfigPath(), "utf8"));
  assert.deepEqual(config, { apiUrl: "https://cohub-machine-test.invalid", machineId: "m-1", name: "studio", credential: "chm_secret", roots: [realpathSync(allowed)] });
  assert.equal(statSync(machineConfigPath()).mode & 0o777, 0o600);
  const pid = runningMachinePid();
  assert.ok(pid);

  assert.match(await run("up", "--detach"), /already serving in the background/);
  await run("down");
  assert.equal(runningMachinePid(), null);
});

test("port previews need a local opt-in and can be revoked", async () => {
  await run("allow-port", "5173");
  await run("allow-port", "5173");
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).ports, [5173]);
  await run("disallow-port", "5173");
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).ports, []);
});

test("serve allows a folder on this computer and makes it a new local Space", async () => {
  const folder = join(home, "project");
  mkdirSync(folder);
  await run("serve", folder);
  const created = requests.find((request) => request.method === "POST" && request.path === "/api/spaces");
  assert.deepEqual(created?.body, { name: "project", config: { sandbox: { provider: "local" } }, machine: { name: "studio", root: realpathSync(folder) } });
  assert.equal(requests.filter((request) => request.method === "PUT").length, 0);
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).roots, [realpathSync(join(home, "allowed")), realpathSync(folder)]);
  await run("disallow", folder);
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).roots, [realpathSync(join(home, "allowed"))]);

  const before = requests.length;
  await run("serve", folder);
  assert.equal(requests.slice(before).filter((request) => request.method !== "GET").length, 0);
});

test("import targets a running Machine Space without a local Runtime binding", async () => {
  const id = crypto.randomUUID();
  const output = await run("import", "--space", id, "--harness", "codex", "--session", "video", "--json");
  assert.deepEqual(JSON.parse(output), { accepted: true });
  assert.equal(requests.at(-1)?.path, `/api/spaces/${id}/runtime/chats/import`);
  assert.deepEqual(requests.at(-1)?.body, { harness: "codex", nativeSessionId: "video" });
});

test("ports and folders of another of your machines are allowed from here", async () => {
  const before = requests.length;
  await run("allow-port", "3000", "-m", "studio");
  await run("disallow-port", "3000", "-m", "studio");
  assert.match(await run("allow", "/srv/data", "-m", "studio"), /Allowed \/srv\/data on studio/);
  assert.deepEqual(requests.slice(before).map(({ method, path }) => `${method} ${path}`), [
    "PUT /api/me/machines/studio/ports/3000",
    "DELETE /api/me/machines/studio/ports/3000",
    "PUT /api/me/machines/studio/folders",
  ]);
});

test("run -m runs a command on the machine and streams its output from there until it ends", async () => {
  const { maybeHandleRunCommand } = await import("../../src/commands/run.js");
  const before = requests.length;
  const queued = await capture(() => maybeHandleRunCommand(["run", "-m", "studio", "--async", "--json", "--", "python", "train.py"]));
  assert.equal(JSON.parse(queued).taskRunId, "6f1c2a9e-1b2c-4d3e-8f40-5a6b7c8d9e0f");
  assert.deepEqual(requests.slice(before).map((request) => [request.method, request.path, request.body]), [
    ["POST", "/api/me/machines/studio/runs", { command: "python train.py", wake: true }],
  ]);

  const streamed: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
    if (typeof chunk === "string") return write(chunk, ...rest);
    streamed.push(new TextDecoder().decode(chunk));
    return true;
  }) as typeof process.stdout.write;
  const following = requests.length;
  try {
    await maybeHandleRunCommand(["run", "-m", "studio", "--", "python", "train.py"]);
  } finally {
    process.stdout.write = write;
  }
  assert.equal(streamed.join(""), "training\nloss: 0.1\n");
  assert.equal(process.exitCode, 3);
  process.exitCode = 0;
  const relayed = requests.slice(following).filter((request) => request.path.startsWith("/machines/"));
  assert.deepEqual(relayed.map((request) => request.authorization), ["Bearer run-token", "Bearer run-token"]);
});

test("folders lists what a machine allows, then inside one of them", async () => {
  assert.equal(await run("folders"), "/srv/projects\n");
  assert.equal(await run("folders", "/srv/projects"), "/srv/projects/site\n");
});

/** Runs a command that should fail, and returns what it printed to stderr. */
async function failing(...argv: string[]) {
  const errors: string[] = [];
  const writeErr = process.stderr.write.bind(process.stderr);
  const exit = process.exit;
  process.stderr.write = ((chunk: string) => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.exit = ((code?: number) => { throw new Error(`exit ${code}`); }) as typeof process.exit;
  try {
    await assert.rejects(run(...argv), /exit 1/);
  } finally {
    process.stderr.write = writeErr;
    process.exit = exit;
  }
  return errors.join("");
}

test("up explains that an older sandboxd cannot serve machines", async () => {
  const outdated = join(home, "old-sandboxd");
  writeFileSync(outdated, "#!/bin/sh\necho 'flag provided but not defined: -machine' >&2\nexit 2\n");
  chmodSync(outdated, 0o755);
  process.env.COHUB_SANDBOXD_BIN = outdated;
  try {
    assert.match(await failing("up", "--detach"), /This sandboxd cannot serve machines/);
  } finally {
    process.env.COHUB_SANDBOXD_BIN = fakeSandboxd;
  }
});

test("ls uses the execution token and only the discovery endpoint", async () => {
  const before = requests.length;
  assert.equal(await run("ls"), "studio  online\nalice/gpu  offline\n");
  assert.deepEqual(JSON.parse(await run("ls", "--json")), { machines: [{ name: "studio", online: true }, { name: "alice/gpu", online: false }] });
  assert.deepEqual(requests.slice(before).map(({ path, authorization }) => [path, authorization]), [
    ["/api/me/machines/discover", "Bearer test-token"],
    ["/api/me/machines/discover", "Bearer test-token"],
  ]);
});

test("share asks first, since the user's commands run as this computer's user", async () => {
  assert.match(await failing("share", "studio", "@bob"), /Confirmation required[\s\S]*run as the user studio runs as/);
  assert.equal(requests.filter((request) => request.path.endsWith("/grants")).length, 0);
  assert.match(await run("share", "studio", "@bob", "--yes"), /Shared studio with @bob · now shared with 1/);
  assert.deepEqual(requests.at(-1)?.body, { username: "bob" });
  const listed = await run("list");
  assert.match(listed, /running\s+nvidia-smi\s+@bob\s+run-1\n {4}shared with @bob[\s\S]*Shared with you[\s\S]*alice\/gpu/);
  assert.doesNotMatch(listed, /run-0/);
  assert.match(await run("unshare", "studio", "bob"), /Stopped sharing studio with @bob/);
});

test("a machine shared with you is served from and left as <owner>/<name>", async () => {
  await run("serve", "-m", "alice/gpu", "/srv/data");
  const created = requests.filter((request) => request.method === "POST" && request.path === "/api/spaces").at(-1);
  assert.deepEqual(created?.body, { name: "data", config: { sandbox: { provider: "local" } }, machine: { name: "alice/gpu", root: "/srv/data" } });
  assert.match(await run("leave", "alice/gpu"), /Left alice\/gpu/);
});

test("machine folder paths follow the machine's own OS", () => {
  assert.equal(normalizeMachineRoot("C:/Users/Me/Project/", "windows"), "c:\\users\\me\\project");
  assert.equal(normalizeMachineRoot("/srv/data/", "linux"), "/srv/data");
  assert.equal(normalizeMachineRoot("/srv/data", "windows"), null);
  assert.equal(normalizeMachineRoot("relative", "linux"), null);
  assert.equal(normalizeMachineRoot("/srv/project ", "linux"), "/srv/project ");
  assert.equal(machineBasename("c:\\users\\me\\project", "windows"), "project");
  assert.equal(machineBasename("/srv/data", "linux"), "data");
});
