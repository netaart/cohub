import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFeishuBindingKey,
  filterFeishuProviderEvent,
  resolveFeishuMessageRelations,
} from "./utils.js";

test("p2p and group replies stay in the chat conversation unless they carry an explicit thread id", () => {
  for (const chat_type of ["p2p", "group"] as const) {
    const reply = resolveFeishuMessageRelations({
      chat_type,
      parent_id: "message-parent",
      root_id: "message-root",
    });
    assert.deepEqual(reply, {
      conversationThreadId: null,
      parentMessageId: "message-parent",
      rootMessageId: "message-root",
      threadId: null,
    }, chat_type);
    assert.equal(buildFeishuBindingKey("chat-1", reply.conversationThreadId), "feishu:conversation:chat-1", chat_type);

    const thread = resolveFeishuMessageRelations({
      chat_type,
      parent_id: "message-parent",
      root_id: "message-root",
      thread_id: "thread-1",
    });
    assert.equal(thread.conversationThreadId, "thread-1", chat_type);
    assert.equal(buildFeishuBindingKey("chat-1", thread.conversationThreadId), "feishu:conversation:chat-1:thread-1", chat_type);
  }
});

test("Feishu provider events omit only sensitive top-level fields", () => {
  const nested = { token: "nested-token", tenant_key: "nested-tenant", value: 1 };
  const providerEvent = filterFeishuProviderEvent({
    token: "top-level-token",
    tenant_key: "top-level-tenant",
    event_id: "event-1",
    nested,
  });

  assert.deepEqual(providerEvent, {
    event_id: "event-1",
    nested,
  });
  assert.equal((providerEvent as { nested: unknown }).nested, nested);
  assert.equal(filterFeishuProviderEvent(null), null);
  assert.equal(filterFeishuProviderEvent("event"), "event");
});
