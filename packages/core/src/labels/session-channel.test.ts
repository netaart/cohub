import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getSessionChannelLabelSystemKey,
  parseSessionChannelLabelSystemKey,
  SESSION_CHANNEL_ROOT_LABEL_SYSTEM_KEY,
} from "./session-channel.js";

test("parseSessionChannelLabelSystemKey reads channel ids", () => {
  const channelId = "11111111-2222-4333-8444-555555555555";
  assert.equal(parseSessionChannelLabelSystemKey(getSessionChannelLabelSystemKey(channelId)), channelId);
  assert.equal(parseSessionChannelLabelSystemKey(SESSION_CHANNEL_ROOT_LABEL_SYSTEM_KEY), null);
  assert.equal(parseSessionChannelLabelSystemKey("session-user:abc"), null);
  assert.equal(parseSessionChannelLabelSystemKey(null), null);
});
