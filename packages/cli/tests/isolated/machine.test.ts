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
writeFileSync(fakeSandboxd, "#!/bin/sh\necho '{\"level\":\"INFO\",\"msg\":\"relay tunnel connected\"}'\nexec sleep 60\n");
chmodSync(fakeSandboxd, 0o755);
process.env.COHUB_SANDBOXD_BIN = fakeSandboxd;
after(() => rmSync(home, { recursive: true, force: true }));

const { registerMachine } = await import("../../src/commands/machine.js");
const { machineConfigPath, runningMachinePid } = await import("../../src/machine/local.js");

type Request = { method: string; path: string; body: unknown; credential: string | null; authorization: string | null };
const requests: Request[] = [];
const served: Array<{ id: string; name: string; root: string; status: string; error: null }> = [];
const machine = { id: "m-1", name: "studio", hostname: "studio", os: "linux", arch: "x64", version: null, online: true, lastSeenAt: null, createdAt: "2026-12-17T00:00:00.000Z", grants: [] };

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = (init?.method ?? "GET").toUpperCase();
  const headers = new Headers(init?.headers);
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url.pathname, body, credential: headers.get("x-machine-credential"), authorization: headers.get("authorization") });
  const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  if (method === "POST" && url.pathname === "/api/me/machines/pairings") return json({ code: "ABCD-EFGH-JKMN", expiresAt: "2026-12-17T00:10:00.000Z" }, 201);
  if (method === "POST" && url.pathname === "/api/machines/enroll") return json({ machine: { id: "m-1", name: "studio" }, credential: "chm_secret" }, 201);
  if (method === "GET" && url.pathname === "/api/me/machines") return json({ machines: [{ ...machine, spaces: served }], shared: [] });
  if (method === "POST" && url.pathname === "/api/spaces") return json({ space: { id: "space-1", name: body.name }, taskRunId: null }, 201);
  if (method === "GET" && url.pathname === "/api/spaces") return json({ items: [], pageInfo: { nextCursor: null, hasMore: false } });
  if (method === "GET" && url.pathname === "/api/me/machines/studio/folders") {
    const path = url.searchParams.get("path");
    return json(path ? { path, parent: null, folders: [{ name: "site", path: `${path}/site` }] } : { path: null, parent: null, folders: [{ name: "/srv/projects", path: "/srv/projects" }] });
  }
  if (method === "POST" && url.pathname === "/api/me/machines/studio/runs") return json({ spaceId: "space-1", taskRunId: "task-1", cwd: "run-1" }, 201);
  if (method === "PUT" && url.pathname === "/api/me/machines/studio/spaces/space-1") {
    served.push({ id: "space-1", name: "project", root: body.root, status: "offline", error: null });
    return json({ machines: [{ ...machine, spaces: served }], shared: [] });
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

test("serve allows a folder on this computer and makes it a new local Space", async () => {
  const folder = join(home, "project");
  mkdirSync(folder);
  await run("serve", folder);
  const created = requests.find((request) => request.method === "POST" && request.path === "/api/spaces");
  assert.deepEqual(created?.body, { name: "project", config: { sandbox: { provider: "local" } } });
  const bound = requests.find((request) => request.method === "PUT");
  assert.deepEqual(bound?.body, { root: realpathSync(folder) });
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).roots, [realpathSync(join(home, "allowed")), realpathSync(folder)]);
  await run("disallow", folder);
  assert.deepEqual(JSON.parse(readFileSync(machineConfigPath(), "utf8")).roots, [realpathSync(join(home, "allowed"))]);

  const before = requests.length;
  await run("serve", folder);
  assert.equal(requests.slice(before).filter((request) => request.method !== "GET").length, 0);
});

test("run -m serves a runs Space on the machine once, then queues commands in it", async () => {
  const { maybeHandleRunCommand } = await import("../../src/commands/run.js");
  const before = requests.length;
  const output = await capture(() => maybeHandleRunCommand(["run", "-m", "studio", "--async", "--json", "--", "echo", "hi"]));
  assert.equal(JSON.parse(output).taskRunId, "task-1");
  const sent = requests.slice(before).filter((request) => request.method !== "GET");
  assert.deepEqual(sent.map((request) => [request.method, request.path, request.body]), [
    ["POST", "/api/spaces", { name: "studio runs", config: { sandbox: { provider: "local" } } }],
    ["PUT", "/api/me/machines/studio/spaces/space-1", { root: "@runs" }],
    ["POST", "/api/me/machines/studio/runs", { command: "echo hi" }],
  ]);

  const again = requests.length;
  await capture(() => maybeHandleRunCommand(["run", "-m", "studio", "--async", "--json", "--", "echo", "again"]));
  assert.deepEqual(requests.slice(again).filter((request) => request.method !== "GET").map((request) => request.path), ["/api/me/machines/studio/runs"]);
});

test("folders lists what a machine allows, then inside one of them", async () => {
  assert.equal(await run("folders"), "/srv/projects\n");
  assert.equal(await run("folders", "/srv/projects"), "/srv/projects/site\n");
});

test("up explains that an older sandboxd cannot serve machines", async () => {
  const outdated = join(home, "old-sandboxd");
  writeFileSync(outdated, "#!/bin/sh\necho 'flag provided but not defined: -machine' >&2\nexit 2\n");
  chmodSync(outdated, 0o755);
  process.env.COHUB_SANDBOXD_BIN = outdated;
  const errors: string[] = [];
  const writeErr = process.stderr.write.bind(process.stderr);
  const exit = process.exit;
  process.stderr.write = ((chunk: string) => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.exit = ((code?: number) => { throw new Error(`exit ${code}`); }) as typeof process.exit;
  try {
    await assert.rejects(run("up", "--detach"), /exit 1/);
  } finally {
    process.stderr.write = writeErr;
    process.exit = exit;
    process.env.COHUB_SANDBOXD_BIN = fakeSandboxd;
  }
  assert.match(errors.join(""), /This sandboxd cannot serve machines/);
});
