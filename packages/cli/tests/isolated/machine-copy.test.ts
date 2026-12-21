import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Command } from "commander";

process.env.COHUB_BASE_URL = "https://api.test";
process.env.COHUB_EXECUTION_TOKEN = "execution-token";
const { copyMachineFile, registerMachineCopy } = await import("../../src/machine/copy.js");

test("machine cp sends only the ticket to the relay and never publishes an incomplete or conflicting download", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "machine-copy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = Buffer.from([0, 255, 1, 2]);
  const input = join(dir, "input.bin");
  const output = join(dir, "output.bin");
  await writeFile(input, data);
  const tickets: unknown[] = [];
  let expected = data.length;
  let uploaded: Buffer | undefined;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get("authorization");
    if (String(url).startsWith("https://api.test/")) {
      assert.equal(new URL(url).pathname, "/api/me/machines/alice%2Fstudio/transfer");
      assert.equal(auth, "Bearer execution-token");
      tickets.push(JSON.parse(String(init.body)));
      return Response.json({ token: "file-ticket", url: "https://relay.test/machines/id/transfer" });
    }
    assert.equal(String(url), "https://relay.test/machines/id/transfer");
    assert.equal(auth, "Bearer file-ticket");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    if (init.method === "PUT") {
      assert.equal(new Headers(init.headers).get("x-transfer-size"), String(data.length));
      uploaded = Buffer.from(await (init.body as Blob).arrayBuffer());
      return new Response(null, { status: 204 });
    }
    return new Response(data, { headers: { "x-transfer-size": String(expected) } });
  });
  const cmd = new Command("machine");
  registerMachineCopy(cmd);
  await cmd.parseAsync(["cp", input, "alice/studio:~/shared/"], { from: "user" });
  assert.deepEqual(uploaded, data);
  await copyMachineFile("alice/studio:/shared/input.bin", output);
  assert.deepEqual(await readFile(output), data);
  assert.deepEqual(tickets, [{ path: "~/shared/input.bin", method: "PUT" }, { path: "/shared/input.bin", method: "GET" }]);
  await assert.rejects(copyMachineFile("alice/studio:~/other", output), /already exists/);
  await assert.rejects(copyMachineFile("studio:~/a", "studio:~/b"), /one local path/);
  expected++;
  await assert.rejects(copyMachineFile("alice/studio:~/partial", dir), /Incomplete machine download/);
  assert.deepEqual((await readdir(dir)).sort(), ["input.bin", "output.bin"]);
});
