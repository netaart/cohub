import assert from "node:assert/strict";
import test from "node:test";
import { routeListenerChannel } from "@cohub/protocol/gateway";
import { refusesCredentials } from "./channel-health.js";
import { answers, connectionMessageEvent, outboundChannel } from "./listener-rules.js";

test("a message goes to the channel that names its chat, then to the one that covers the rest", () => {
  const rest = { id: "rest", scope: null };
  const sales = { id: "sales", scope: ["guild-1"] };
  const thread = { id: "thread", scope: ["thread-9"] };
  const channels = [rest, sales, thread];

  assert.equal(routeListenerChannel(channels, ["thread-9", "chat-2", "guild-1"]), thread);
  assert.equal(routeListenerChannel(channels, ["chat-2", "guild-1"]), sales);
  assert.equal(routeListenerChannel(channels, ["chat-7"]), rest);
  assert.equal(routeListenerChannel([sales], ["chat-7"]), null);
});

test("outside direct chats a channel answers only when addressed, unless its config opts out", () => {
  const group = { scope: ["chat"], direct: false, mentioned: false };

  assert.equal(answers(null, { ...group, direct: true }), true);
  assert.equal(answers(null, { ...group, mentioned: true }), true);
  assert.equal(answers(null, group), false);
  assert.equal(answers({ inbound: { requireMentionInGroup: true } }, group), false);
  assert.equal(answers({ inbound: { requireMentionInGroup: false } }, group), true);
  assert.equal(answers({ inbound: { requireMentionInGuild: false } }, group), true);
});

test("only a rejected sign-in counts as refused credentials", () => {
  assert.equal(refusesCredentials(new Error("An invalid token was provided.")), true);
  assert.equal(refusesCredentials(new Error("connect ETIMEDOUT")), false);
  assert.equal(refusesCredentials(new Error("WebSocket closed: code=4014")), false);
});

test("a message reaches hooks under its chat's and the service's id, as text", () => {
  const event = connectionMessageEvent({ id: "conn-1", connector: "discord_bot" }, "space-1", {
    eventId: "evt-1",
    eventType: "message_create",
    timestamp: 1_700_000_000_000,
    channelId: "channel-1",
    provider: "discord",
    externalChatId: "chat-2",
    externalMessageId: "msg-3",
    conversation: { id: "chat-2", kind: "group" },
    sender: { id: "user-4", role: "admin" },
    content: [{ type: "text", text: "deploy" }, { type: "image", url: "https://cdn.example/a.png" } as never, { type: "text", text: "now" }],
  });

  assert.deepEqual(event, {
    id: "conn-1:chat-2:msg-3",
    type: "connection.message",
    timestamp: 1_700_000_000_000,
    spaceId: "space-1",
    payload: {
      spaceChannelId: "channel-1",
      connectionId: "conn-1",
      connector: "discord_bot",
      chatId: "chat-2",
      chatKind: "group",
      messageId: "msg-3",
      sender: { id: "user-4", name: null, role: "admin" },
      text: "deploy\nnow",
    },
  });
});

test("a Slack reply can only go to the current owner of the thread or its parent channel", () => {
  const rest = { id: "rest", scope: null };
  const channel = { id: "new", scope: ["C1"] };
  const thread = { id: "specific", scope: ["C1:123.45"] };
  const cmd = { provider: "slack" as const, channelId: "rest", externalChatId: "C1:123.45" };
  assert.equal(outboundChannel([rest, channel], cmd), null);
  assert.equal(outboundChannel([rest, channel], { ...cmd, channelId: "new" }), channel);
  assert.equal(outboundChannel([rest, channel, thread], { ...cmd, channelId: "new" }), null);
  assert.equal(outboundChannel([rest, channel, thread], { ...cmd, channelId: "specific" }), thread);
});
