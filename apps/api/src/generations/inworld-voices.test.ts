import assert from "node:assert/strict";
import { test } from "node:test";
import { createInworldVoiceService } from "./inworld-voices.js";

test("voice design is not implicitly unbilled when the dev relay is configured", async () => {
  const voices = createInworldVoiceService({
    ENV: "dev",
    INWORLD_VOICE_RELAY_BASE_URL: "https://relay.example.test",
    INWORLD_VOICE_RELAY_TOKEN: "test-token",
  });
  assert.ok(voices);
  await assert.rejects(voices.design({ prompt: "Fixture", previewText: "Fixture" }), {
    code: "voice_design_disabled",
  });
});
