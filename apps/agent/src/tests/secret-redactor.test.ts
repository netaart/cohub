import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createSecretRedactor } from "../runtime/secret-redactor.js";

const caData = randomBytes(1200).toString("base64");
const kubeconfig = `clusters:\n- cluster:\n    certificate-authority-data: ${caData}\n    server: https://kube.example.com:6443\ncurrent-context: production\n`;
const env = {
  KUBECONFIG_DATA: kubeconfig,
  API_KEY: "sk-proj-Q7f9A8b7C6d5E",
  LONG_KEY: "sk-proj-Q7f9A8b7C6d5EzZ9",
  DATABASE_URL: "postgres://app:Tr0ub4dor-pass@db.internal:5432/app",
  MODEL: "gpt-4o-mini-2024-07-18",
  BASE_URL: "https://api.openai.com/v1",
};

test("hides key material and keeps ordinary values readable", () => {
  const output = createSecretRedactor({ env, token: "cohub_exec_7f3a9c2e1b" })
    .redact(`${kubeconfig}key=sk-proj-Q7f9A8b7C6d5E pass=Tr0ub4dor-pass token=cohub_exec_7f3a9c2e1b gpt-4o-mini-2024-07-18 https://api.openai.com/v1`);
  assert.equal(
    output,
    "clusters:\n- cluster:\n    certificate-authority-data: [REDACTED:KUBECONFIG_DATA]\n    server: https://kube.example.com:6443\ncurrent-context: production\n"
      + "key=[REDACTED:API_KEY] pass=[REDACTED:DATABASE_URL] token=[REDACTED_TOKEN] gpt-4o-mini-2024-07-18 https://api.openai.com/v1",
  );
});

test("hides secrets split across chunks, waiting for a longer secret with the same start", () => {
  const stream = createSecretRedactor({ env }).stream();
  const chunks = [...(`a ${caData} `.match(/[\s\S]{1,7}/g) ?? []), "b sk-proj-Q7f9A8b7C6d5E", "zZ9 c"];
  const output = chunks.map((chunk) => stream.push(chunk)).join("") + stream.flush();
  assert.equal(output, "a [REDACTED:KUBECONFIG_DATA] b [REDACTED:LONG_KEY] c");
});
