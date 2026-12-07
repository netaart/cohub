import assert from "node:assert/strict";
import test from "node:test";
import { classifyChannelError } from "./channel-health.js";

test("classifies QQ permission and frequency-limit errors", () => {
  assert.deepEqual(classifyChannelError("WebSocket closed: code=4014"), {
    reasonCode: "permission",
    message: "Missing permissions",
    detail: "WebSocket closed: code=4014",
  });
  assert.deepEqual(classifyChannelError("QQ API GET /gateway failed: 400 接口调用超过频率限制"), {
    reasonCode: "rate_limit",
    message: "Rate limited",
    detail: "QQ API GET /gateway failed: 400 接口调用超过频率限制",
  });
});
