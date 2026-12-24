import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createSecretRedactor } from "../runtime/secret-redactor.js";

const caData = randomBytes(1200).toString("base64");
const secrets = {
  KUBECONFIG_DATA: `clusters:\n- cluster:\n    certificate-authority-data: ${caData}\n`,
  PASSPHRASE: "correct-horse-battery",
  DATABASE_URL: "postgres://app:Tr0ub4dor%2Fpass@db.internal:5432/app",
  API_KEY: "sk-proj-Q7f9A8b7C6d5E",
  LONG_KEY: "sk-proj-Q7f9A8b7C6d5EzZ9",
};

test("hides every secret, whole or in part, and nothing that only looks like one", () => {
  const output = createSecretRedactor({ secrets, token: "cohub_exec_7f3a9c2e1b" })
    .redact(`  certificate-authority-data: ${caData}\npass=correct-horse-battery db=Tr0ub4dor/pass url=app:Tr0ub4dor%2Fpass@db.internal token=cohub_exec_7f3a9c2e1b Qwen/Qwen3-235B-A22B /workspace/MyProject2/out`);
  assert.equal(
    output,
    "  [REDACTED:KUBECONFIG_DATA]\npass=[REDACTED:PASSPHRASE] db=[REDACTED:DATABASE_URL] url=app:[REDACTED:DATABASE_URL]@db.internal token=[REDACTED_TOKEN] Qwen/Qwen3-235B-A22B /workspace/MyProject2/out",
  );
});

test("hides secrets split across chunks, waiting for a longer secret with the same start", () => {
  const stream = createSecretRedactor({ secrets }).stream();
  const chunks = [...(`a certificate-authority-data: ${caData} `.match(/[\s\S]{1,7}/g) ?? []), "b sk-proj-Q7f9A8b7C6d5E", "zZ9 c"];
  const output = chunks.map((chunk) => stream.push(chunk)).join("") + stream.flush();
  assert.equal(output, "a [REDACTED:KUBECONFIG_DATA] b [REDACTED:LONG_KEY] c");
});
