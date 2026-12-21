import assert from "node:assert/strict";
import { test } from "node:test";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ImageToTextConfig } from "@cohub/infra/config-runtime/model-tasks";
import { prepareCompletionImagesForModel } from "./image-to-text.js";

const config: ImageToTextConfig = {
  enabled: true,
  model: {
    provider: "cohub",
    id: "vlm",
    api: "openai-responses",
    baseUrl: "https://example.com/v1",
    apiKey: "VLM_API_KEY",
    reasoning: false,
    input: ["text", "image"],
  },
  prompt: "Describe the image.",
};

const textModel = { provider: "cohub", id: "text-model", input: ["text"] } as Model<Api>;
const visionModel = { provider: "cohub", id: "vision-model", input: ["text", "image"] } as Model<Api>;

function messagesWithStoredDescription() {
  return [{
    role: "user" as const,
    content: [
      { type: "text" as const, text: "What is shown?" },
      {
        type: "image" as const,
        source: { type: "base64" as const, media_type: "image/png", data: "aGVsbG8=" },
        _meta: {
          cohub: {
            imageDescription: {
              text: "A settings dialog.",
              provider: "cohub",
              model: "vlm",
              generatedAt: "2026-08-03T10:00:00.000Z",
            },
          },
        },
      },
    ],
    timestamp: Date.now(),
  }];
}

test("text-only completion reuses stored descriptions without changing canonical images", async () => {
  const messages = messagesWithStoredDescription();
  const original = structuredClone(messages);
  const prepared = await prepareCompletionImagesForModel({ messages, targetModel: textModel, config });

  assert.deepEqual(messages, original);
  assert.equal(prepared.calls.length, 0);
  assert.equal(prepared.messages[0]?.content[1]?.type, "image");
  const projectedBlock = prepared.projectedMessages[0]?.content[1];
  assert.equal(projectedBlock?.type, "text");
  assert.match((projectedBlock as { text: string }).text, /A settings dialog/);
});

test("vision completion shares the original messages without duplicating image data", async () => {
  const messages = messagesWithStoredDescription();
  const prepared = await prepareCompletionImagesForModel({ messages, targetModel: visionModel, config });
  assert.strictEqual(prepared.messages, messages);
  assert.strictEqual(prepared.projectedMessages, messages);
  assert.equal(prepared.calls.length, 0);
});

test("parallel descriptions update the archive and projection without modifying input images", async (t) => {
  const image = { type: "image" as const, source: { type: "base64" as const, media_type: "image/png", data: "aGVsbG8=" } };
  const messages = [{ role: "user" as const, content: [image, image] }];
  const original = structuredClone(messages);
  t.mock.method(globalThis, "fetch", async () => {
    const chunk = { choices: [{ index: 0, delta: { role: "assistant", content: "A dialog." }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const prepared = await prepareCompletionImagesForModel({
    messages,
    targetModel: textModel,
    config: { ...config, model: { ...config.model, api: "openai-completions" } },
  });

  assert.deepEqual(messages, original);
  assert.deepEqual(prepared.calls.map((call) => [call.imageIndex, call.status]), [[0, "succeeded"], [1, "succeeded"]]);
  assert.deepEqual(prepared.messages[0]?.content.map((block) => block.type), ["image", "image"]);
  assert.deepEqual(prepared.projectedMessages[0]?.content.map((block) => block.type), ["text", "text"]);
});
