import assert from "node:assert/strict";
import test from "node:test";
import { AuthorizationError } from "@cohub/identity";
import {
  LOCAL_SANDBOX_INVALID_TOKEN_MESSAGE,
  describeLocalSandboxTokenFailure,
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

test("relay close codes distinguish unauthorized from forbidden and unavailable", () => {
  assert.deepEqual(relayAuthClose(401), { code: 4401, reason: "unauthorized" });
  assert.deepEqual(relayAuthClose(403), { code: 4403, reason: "forbidden" });
  assert.deepEqual(relayAuthClose(409), { code: 4403, reason: "forbidden" });
  assert.deepEqual(relayAuthClose(500), { code: 1011, reason: "authorization unavailable" });
});
