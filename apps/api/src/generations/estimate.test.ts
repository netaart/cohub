import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getBuiltinGenerationModel } from "@neta-art/generation";
import { config } from "../config.js";
import { estimateGenerationUsd } from "./estimate.js";

const originalFetch = globalThis.fetch;
const originalKey = config.generationApiKey;

afterEach(() => {
  globalThis.fetch = originalFetch;
  config.generationApiKey = originalKey;
});

function stubGateway(response: () => Response) {
  const bodies: string[] = [];
  config.generationApiKey = "test-key";
  globalThis.fetch = async (_url, init) => {
    bodies.push(String(init?.body));
    return response();
  };
  return bodies;
}

const seedance = () => {
  const declaration = getBuiltinGenerationModel("seedance-2-0");
  assert.ok(declaration, "the Generation SDK declares seedance-2-0");
  return declaration;
};

test("estimates from the request shape without sending media or needing a prompt", async () => {
  const bodies = stubGateway(() => Response.json({ currency: "USD", amount: 1.9, estimated: true }));
  const amount = await estimateGenerationUsd({
    declaration: seedance(),
    content: [
      { type: "image", meta: { role: "reference_image" } },
      { type: "video", source: { type: "url", url: "https://cdn.example.com/clip.mp4" }, meta: { role: "reference_video" } },
    ],
    parameters: { resolution: "720p", duration: 5 },
  });

  assert.equal(amount, 1.9);
  const payload = JSON.parse(bodies[0] ?? "{}");
  assert.equal(payload.prompt, "estimate");
  assert.deepEqual(payload.metadata.content.map((item: { role: string }) => item.role), ["reference_image", "reference_video"]);
  assert.match(bodies[0] ?? "", /https:\/\/estimate\.invalid\/image/);
  assert.match(bodies[0] ?? "", /https:\/\/cdn\.example\.com\/clip\.mp4/);
});

test("adds a placeholder prompt only when the selected operation takes text", async () => {
  const bodies = stubGateway(() => Response.json({ currency: "USD", amount: 0.8, estimated: true }));
  const declaration = getBuiltinGenerationModel("kling-4.5-preview");
  assert.ok(declaration, "the Generation SDK declares kling-4.5-preview");
  const amount = await estimateGenerationUsd({
    declaration,
    content: [],
    parameters: { operation: "draft-to-video", draft_id: "task_exampleDraftId" },
  });

  assert.equal(amount, 0.8);
  assert.doesNotMatch(bodies[0] ?? "", /"estimate"/);
});
