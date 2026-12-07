import assert from "node:assert/strict";
import { test } from "node:test";
import { recordAuthTrace } from "./auth-observability.js";

function trace(input: Parameters<typeof recordAuthTrace>[1]) {
  const attributes = new Map<string, unknown>();
  recordAuthTrace(
    {
      setAttribute(key, value) {
        attributes.set(key, value);
        return this;
      },
    },
    input,
  );
  return Object.fromEntries(attributes);
}

test("records only fixed auth trace attributes for each outcome", () => {
  for (const principalType of ["user", "execution", "preview_session", "app_session"] as const) {
    assert.deepEqual(trace({ credentialPresent: true, principalType, outcome: "authenticated" }), {
      "cohub.auth.credential_present": true,
      "cohub.auth.principal_type": principalType,
      "cohub.auth.outcome": "authenticated",
    });
  }
  assert.deepEqual(trace({ credentialPresent: false, principalType: "anonymous", outcome: "anonymous" }), {
    "cohub.auth.credential_present": false,
    "cohub.auth.principal_type": "anonymous",
    "cohub.auth.outcome": "anonymous",
  });
  assert.deepEqual(
    trace({ credentialPresent: true, principalType: "anonymous", outcome: "rejected", failureCategory: "invalid_user_token" }),
    {
      "cohub.auth.credential_present": true,
      "cohub.auth.principal_type": "anonymous",
      "cohub.auth.outcome": "rejected",
      "cohub.auth.failure_category": "invalid_user_token",
    },
  );
});
