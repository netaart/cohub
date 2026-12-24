import assert from "node:assert/strict";
import test from "node:test";
import { rawInboundEvent } from "./rules.js";

test("Discord mention parsing cannot mutate the stored event", () => {
  const mention = { id: "user", member: {} };
  const packet = { t: "MESSAGE_CREATE", d: { id: "msg", mentions: [mention] } };
  const expected = JSON.stringify(packet);
  const raw = rawInboundEvent(packet);
  Object.assign(mention.member, { user: mention });
  assert.equal(JSON.stringify(raw?.event), expected);
});
