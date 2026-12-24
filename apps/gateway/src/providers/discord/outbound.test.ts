import assert from "node:assert/strict";
import test from "node:test";
import type { DiscordDeliveryPlan } from "@cohub/protocol/gateway";
import { createOutboundCheckpoint } from "../../outbound-progress.js";
import { deliverDiscordReply } from "./outbound.js";

const plan: DiscordDeliveryPlan = {
  adapter: "discord", mode: "upsert", primaryText: "one", continuationChunks: ["two"],
  attachments: ["a", "b"].map((filename) => ({ kind: "image", source: { type: "base64", media_type: "image/png", data: "AQ==" }, filename })),
};

function fixture() {
  const values = new Map<string, string>();
  const signal = new AbortController().signal;
  return { signal, checkpoint: createOutboundCheckpoint({
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => values.set(key, value),
    delete: async (key) => values.delete(key),
  }, signal) };
}

test("a retry after a split resumes the failed file, not the text or completed files", async () => {
  const sent: string[] = [];
  const context = fixture();
  const run = () => deliverDiscordReply("cmd", plan, {
    edit: async () => null,
    send: async ({ content, files }) => {
      if (files && files.length > 1) throw Object.assign(new Error("too large"), { status: 413 });
      sent.push(content ?? "file");
      if (sent.length === 4) throw Object.assign(new Error("unavailable"), { status: 503 });
      return String(sent.length);
    },
  }, context);
  assert.equal((await run()).retryable, true);
  assert.equal((await run()).externalMessageId, "1");
  assert.deepEqual(sent, ["one", "two", "file", "file", "file"]);
});
