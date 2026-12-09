import { nativeFixtureHome } from "../fixtures/native-home.js";
import assert from "node:assert/strict";
import { Command } from "commander";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  clearAuthSession,
  readAuthSession,
  readLastAuthClear,
  requestDeviceCode,
  resolveAccessToken,
  verifyDeviceCode,
} from "../../src/auth.js";
import { createClient } from "../../src/client.js";
import { registerAuth } from "../../src/commands/auth.js";

after(() => rm(nativeFixtureHome, { recursive: true, force: true }));

function resetEnv(t: test.TestContext) {
  for (const key of ["ENV", "COHUB_BASE_URL", "COHUB_EXECUTION_TOKEN", "COHUB_AUTH_SCOPE"] as const) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test("custom servers isolate login state and preserve default sessions", async (t) => {
  resetEnv(t);
  const directory = join(nativeFixtureHome, ".config", "cohub");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "auth.json"), JSON.stringify({
    schemaVersion: 1, env: "prod", issuer: "https://auth.example.test", clientId: "client", resource: "resource", scope: "openid",
    tokenType: "Bearer", accessToken: "default-token", refreshToken: "default-refresh", accessTokenExpiresAt: Date.now() + 3_600_000,
    createdAt: 1, updatedAt: 1,
  }));
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => Response.json(
    String(input).endsWith("/oidc/device/auth")
      ? { device_code: "device", user_code: "USER", verification_uri: "https://auth.example.test/verify", expires_in: 600 }
      : { access_token: "custom-token", refresh_token: "custom-refresh", token_type: "Bearer", expires_in: 3600 },
  ));
  process.env.COHUB_BASE_URL = "https://one.example.test";
  await assert.rejects(resolveAccessToken(), /Not authenticated/);
  await requestDeviceCode();
  process.env.COHUB_BASE_URL = "https://two.example.test";
  await assert.rejects(verifyDeviceCode(), /Device code not found/);
  process.env.COHUB_BASE_URL = "https://one.example.test/";
  await verifyDeviceCode();
  assert.equal(await resolveAccessToken(), "custom-token");
  process.env.COHUB_BASE_URL = "https://two.example.test";
  clearAuthSession();
  assert.equal(readAuthSession(), null);
  process.env.COHUB_BASE_URL = "https://one.example.test";
  assert.equal(await resolveAccessToken(), "custom-token");
  clearAuthSession();
  process.env.COHUB_BASE_URL = "";
  assert.equal(await resolveAccessToken(), "default-token");
});

test("refresh failure diagnostics and shadowed login status", async (t) => {
  resetEnv(t);
  process.env.COHUB_BASE_URL = "https://diag.example.test";
  let mode: "login" | "transient" | "invalid" = "login";
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/oidc/device/auth")) {
      return Response.json({ device_code: "device", user_code: "USER", verification_uri: "https://auth.example.test/verify", expires_in: 600 });
    }
    if (url.endsWith("/oidc/token")) {
      if (mode === "transient") return Response.json({ error: "server_error" }, { status: 503 });
      if (mode === "invalid") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: "tok-1", refresh_token: "ref-1", token_type: "Bearer", expires_in: 3600, scope: "" });
    }
    return mode === "login"
      ? Response.json({ uuid: "user-1", profile: { username: "eve", displayName: "Eve" }, email: "eve@example.test" })
      : Response.json({ message: "unauthorized" }, { status: 401 });
  });

  process.env.COHUB_EXECUTION_TOKEN = "exec-token";
  const outputs: string[] = [];
  t.mock.method(console, "log", (...args: unknown[]) => { outputs.push(args.map(String).join(" ")); });
  await requestDeviceCode();
  const program = new Command();
  registerAuth(program);
  await program.parseAsync(["node", "cohub", "auth", "login", "--verify-code", "--json"]);
  const loginOut = JSON.parse(outputs.pop() ?? "{}");
  assert.equal(loginOut.source, "logto");
  assert.equal(loginOut.refreshable, true);
  assert.equal(loginOut.shadowedByExecutionToken, true);
  assert.equal(readAuthSession()?.scope, "openid profile email offline_access");

  delete process.env.COHUB_EXECUTION_TOKEN;
  mode = "transient";
  await assert.rejects(createClient().user.getMe(), /unauthorized/);
  assert.equal(readAuthSession()?.refreshToken, "ref-1");

  mode = "invalid";
  await assert.rejects(createClient().user.getMe(), /unauthorized/);
  assert.equal(readAuthSession(), null);
  assert.equal(readLastAuthClear()?.reason, "refresh_failed");
  assert.equal(readLastAuthClear()?.code, "invalid_grant");
  clearAuthSession();
});
