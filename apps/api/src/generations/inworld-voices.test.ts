import assert from "node:assert/strict";
import { test } from "node:test";
import { createInworldVoiceService } from "./inworld-voices.js";
import { createVoiceReceipts } from "./voice-receipts.js";

const key = "test-key-not-a-real-secret-0123456789";
const relay = "https://relay.example.test";
const audience = `${relay}/v1/audio/voices`;
const scope = { spaceId: "space-a", actorId: "actor-a" };
const voiceId = "fixture__design-voice";

function service() {
  const voices = createInworldVoiceService({
    INWORLD_VOICE_RELAY_BASE_URL: relay,
    INWORLD_VOICE_RELAY_TOKEN: "test-token",
    INWORLD_VOICE_RECEIPT_KEY: key,
  });
  assert.ok(voices);
  return voices;
}

test("both mutations require an unexpired receipt for the original actor, Space and relay", async () => {
  const voices = service();
  const receipts = createVoiceReceipts(key, audience);
  const { receipt } = receipts.issue(scope, voiceId);
  assert.equal(receipts.verify(scope, receipt), voiceId);

  const [payload, signature] = receipt.split(".");
  assert.ok(payload && signature);
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  const tampered = Buffer.from(JSON.stringify({ ...claims, voiceId: "a-different-voice" })).toString("base64url");
  const expired = createVoiceReceipts(key, audience, () => 0).issue(scope, voiceId).receipt;
  const wrongRelay = createVoiceReceipts(key, "https://other.example.test/v1/audio/voices").issue(scope, voiceId).receipt;

  for (const mutate of [voices.publish, voices.delete]) {
    await assert.rejects(mutate(scope, voiceId), { code: "invalid_voice_receipt" });
    await assert.rejects(mutate({ ...scope, spaceId: "space-b" }, receipt), { code: "invalid_voice_receipt" });
    await assert.rejects(mutate({ ...scope, actorId: "actor-b" }, receipt), { code: "invalid_voice_receipt" });
    await assert.rejects(mutate(scope, `${tampered}.${signature}`), { code: "invalid_voice_receipt" });
    await assert.rejects(mutate(scope, expired), { code: "invalid_voice_receipt" });
    await assert.rejects(mutate(scope, wrongRelay), { code: "invalid_voice_receipt" });
  }
});

test("voice design is not implicitly unbilled when the relay is configured", async () => {
  await assert.rejects(service().design(scope, { prompt: "Fixture", previewText: "Fixture" }), {
    code: "voice_design_disabled",
  });
});
