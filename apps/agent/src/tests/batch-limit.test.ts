import assert from "node:assert/strict";
import { test } from "node:test";
import { limitBatchSize, limitBatchToExecutionSettings, limitBatchToFollowupDelivery, resolveBatchContextWindow } from "../runtime/batch-limit.js";
import type { MessageQueueConfig } from "../runtime/message-queue-config.js";

const turn = (size: number) => ({ size });

test("batches are bounded by message count, byte budget and always keep the owner", () => {
  const sizeOf = (item: { size: number }) => item.size;
  assert.deepEqual(limitBatchSize([turn(1), turn(2), turn(3)], sizeOf, { messages: 2, bytes: 100 }), [turn(1), turn(2)]);
  assert.deepEqual(limitBatchSize([turn(4), turn(4), turn(4)], sizeOf, { messages: 10, bytes: 9 }), [turn(4), turn(4)]);
  // A single input larger than the whole budget still runs alone; it cannot be split further.
  assert.deepEqual(limitBatchSize([turn(50), turn(1)], sizeOf, { messages: 10, bytes: 9 }), [turn(50)]);
  assert.deepEqual(limitBatchSize([], sizeOf, { messages: 10, bytes: 9 }), []);
});

test("a change of Harness or approval mode ends a batch so the owner's settings never cover earlier inputs", () => {
  const turn = (approvalMode?: string, harness?: string) => ({ meta: { ...(approvalMode ? { approvalMode } : {}), ...(harness ? { harness } : {}) } });
  const same = [turn("read_only"), turn("read_only")];
  assert.deepEqual(limitBatchToExecutionSettings(same), same);
  assert.deepEqual(limitBatchToExecutionSettings([turn("read_only"), turn("full_access")]), [turn("read_only")]);
  assert.deepEqual(limitBatchToExecutionSettings([turn(), turn("auto")]), [turn()]);
  assert.deepEqual(limitBatchToExecutionSettings([turn(), turn()]), [turn(), turn()]);
  assert.deepEqual(limitBatchToExecutionSettings([turn(undefined, "cohub"), turn(undefined, "codex")]), [turn(undefined, "cohub")]);
});

test("only consecutive follow-ups set to together share a turn in a mixed queue", () => {
  const queue = ["human", "human", "agent", "agent", "human", "agent", "automation"].map((initiator, index) => ({
    sequence: index + 1, meta: { initiator },
  }));
  function drain(config: MessageQueueConfig | null) {
    const pending = [...queue];
    const batches: number[][] = [];
    while (pending.length) {
      const batch = limitBatchToFollowupDelivery(pending, config);
      assert.ok(batch.length);
      batches.push(batch.map((turn) => turn.sequence));
      pending.splice(0, batch.length);
    }
    return batches;
  }
  assert.deepEqual(drain({ version: 1, followupDelivery: "one_by_one", agentFollowupDelivery: "together" }), [[1], [2], [3, 4], [5], [6], [7]]);
  assert.deepEqual(drain({ version: 1, followupDelivery: "together", agentFollowupDelivery: "one_by_one" }), [[1, 2], [3], [4], [5], [6], [7]]);
  assert.deepEqual(drain({ version: 1, followupDelivery: "one_by_one" }), [[1], [2], [3], [4], [5], [6], [7]]);
  assert.deepEqual(drain({ version: 1, followupDelivery: "together", agentFollowupDelivery: "together" }), [[1, 2, 3, 4, 5, 6, 7]]);
  assert.deepEqual(drain(null), [[1, 2, 3, 4, 5, 6, 7]]);
});

test("an agent reply and a prompt with caller provenance use the agent mode without a recorded initiator", () => {
  const caller = { spaceId: crypto.randomUUID(), sessionId: crypto.randomUUID(), turnId: crypto.randomUUID() };
  const reply = { meta: { origin: { kind: "reply", ...caller } } };
  const prompt = { meta: { source: "cli", requestSource: caller } };
  const human = { meta: { source: "cli" } };
  const config: MessageQueueConfig = { version: 1, followupDelivery: "one_by_one", agentFollowupDelivery: "together" };
  assert.deepEqual(limitBatchToFollowupDelivery([reply, prompt, human, reply], config), [reply, prompt]);
});

test("a context window request on any merged follow-up applies, newest first", () => {
  const turn = (requestedContextWindow?: number) => ({ meta: requestedContextWindow ? { requestedContextWindow } : {} });
  assert.equal(resolveBatchContextWindow([turn(150_000), turn()]), 150_000);
  assert.equal(resolveBatchContextWindow([turn(150_000), turn(90_000)]), 90_000);
  assert.equal(resolveBatchContextWindow([turn(), { meta: null }]), undefined);
});
