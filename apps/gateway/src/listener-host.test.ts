import assert from "node:assert/strict";
import test from "node:test";
import { routeListenerChannel } from "@cohub/protocol/gateway";
import { refusesCredentials } from "./channel-health.js";
import { answers } from "./listener-host.js";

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
