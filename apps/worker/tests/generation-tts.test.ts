import assert from "node:assert/strict";
import { test } from "node:test";
import { createGenerationClient, getBuiltinGenerationModel } from "@neta-art/generation";

function generationClient(model: string) {
  const declaration = getBuiltinGenerationModel(model);
  assert.ok(declaration);
  return {
    declaration,
    client: createGenerationClient({
      models: [declaration],
      includeBuiltinModels: false,
    }),
  };
}

test("validates the documented Qwen voice design and public URL clone requests", () => {
  const { client, declaration } = generationClient("qwen-audio-3.1-tts-flash");
  const resolved = client.validate({
    model: declaration.model,
    content: [{ type: "text", text: "Welcome to Cohub. This voice was created from a description." }],
    meta: { voice_prompt: "A calm, clear male narrator with a warm tone" },
  });

  assert.equal(resolved.meta.voice_prompt, "A calm, clear male narrator with a warm tone");

  const clone = client.validate({
    model: declaration.model,
    content: [
      { type: "text", text: "Welcome to Cohub. This voice follows the reference recording." },
      { type: "audio", source: { type: "url", url: "https://example.com/reference.mp3" } },
    ],
  });

  assert.equal(clone.request.content[1]?.type, "audio");
});
