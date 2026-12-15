import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMessageQueueConfig } from "../runtime/message-queue-config.js";

test("message queue config accepts both delivery modes and rejects unknown versions, modes and fields", () => {
  assert.deepEqual(parseMessageQueueConfig("{\"version\":1,\"followupDelivery\":\"together\"}"), { version: 1, followupDelivery: "together" });
  assert.deepEqual(parseMessageQueueConfig("{\"version\":1,\"followupDelivery\":\"one_by_one\"}"), { version: 1, followupDelivery: "one_by_one" });
  assert.throws(() => parseMessageQueueConfig("{\"version\":2,\"followupDelivery\":\"together\"}"), /Unsupported message queue config version/);
  assert.throws(() => parseMessageQueueConfig("{\"version\":1}"), /Unknown followupDelivery/);
  assert.throws(() => parseMessageQueueConfig("{\"version\":1,\"followupDelivery\":\"merge\"}"), /Unknown followupDelivery/);
  assert.throws(() => parseMessageQueueConfig("{\"version\":1,\"followupDelivery\":\"together\",\"extra\":true}"), /Unknown field/);
  assert.throws(() => parseMessageQueueConfig("[]"), /must be a JSON object/);
});

test("agentFollowupDelivery accepts either mode and rejects invalid overrides", () => {
  const base = { version: 1, followupDelivery: "one_by_one" };
  for (const agentFollowupDelivery of ["together", "one_by_one"]) {
    const config = { ...base, agentFollowupDelivery };
    assert.deepEqual(parseMessageQueueConfig(JSON.stringify(config)), config);
  }
  for (const agentFollowupDelivery of ["merge", null, false]) {
    assert.throws(() => parseMessageQueueConfig(JSON.stringify({ ...base, agentFollowupDelivery })), /Unknown agentFollowupDelivery/);
  }
});
