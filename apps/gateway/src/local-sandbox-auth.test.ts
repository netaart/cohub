import assert from "node:assert/strict";
import test from "node:test";
import { AuthorizationError } from "@cohub/identity";
import {
  LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE,
  describeLocalSandboxTokenFailure,
  isMachineRuntimeToken,
  relayAuthClose,
} from "./local-sandbox-auth.js";

test("expired or invalid tokens are rejected as 401 and third-party access as 403", () => {
  assert.deepEqual(describeLocalSandboxTokenFailure(new AuthorizationError("Jwt is invalid", 401)), {
    ok: false,
    status: 401,
    message: LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE,
  });
  assert.deepEqual(describeLocalSandboxTokenFailure(new Error("boom")), {
    ok: false,
    status: 401,
    message: LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE,
  });
  assert.deepEqual(
    describeLocalSandboxTokenFailure(new AuthorizationError("Current service does not allow third-party access", 403)),
    { ok: false, status: 403, message: "forbidden" },
  );
});

test("only a machine's token skips the user token check", () => {
  const token = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  assert.equal(isMachineRuntimeToken(token({ typ: "machine_runtime" })), true);
  for (const other of [token({ typ: "app_session" }), token(null), "opaque", ""]) assert.equal(isMachineRuntimeToken(other), false);
});

test("relay close codes distinguish unauthorized from forbidden and unavailable", () => {
  assert.deepEqual(relayAuthClose(401), { code: 4401, reason: "unauthorized" });
  assert.deepEqual(relayAuthClose(403), { code: 4403, reason: "forbidden" });
  assert.deepEqual(relayAuthClose(409), { code: 4403, reason: "forbidden" });
  assert.deepEqual(relayAuthClose(500), { code: 1011, reason: "authorization unavailable" });
});
