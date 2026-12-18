import assert from "node:assert/strict";
import { test } from "node:test";
import { GenerationValidationError, getBuiltinGenerationModel } from "@neta-art/generation";
import { createGenerationTaskRequestSchema, resolveGenerationRequestParameters } from "./schema.js";

const MODEL_URL = "https://example.com/model.glb";

const request = (content: unknown[], parameters: Record<string, unknown> = { operation: "retexture" }) => ({
  spaceId: "7017ac35-af78-4274-af06-69e84174427b",
  model: "meshy",
  content,
  parameters,
});

const meshy = () => {
  const declaration = getBuiltinGenerationModel("meshy");
  assert.ok(declaration, "the Generation SDK declares meshy");
  return declaration;
};

test("accepts 3d content blocks with a URL or inline source and rejects unknown or sourceless blocks", () => {
  const parsed = createGenerationTaskRequestSchema.parse(request([
    { type: "3d", source: { type: "url", url: MODEL_URL }, meta: { task_id: "task_1" } },
    { type: "3d", source: { type: "base64", mediaType: "model/gltf-binary", data: "Z2xURg==" } },
    { type: "text", text: "weathered bronze" },
  ]));
  assert.deepEqual(parsed.content[0], {
    type: "3d",
    source: { type: "url", url: MODEL_URL },
    meta: { task_id: "task_1" },
  });
  assert.equal(parsed.content[1]?.type, "3d");
  assert.equal(createGenerationTaskRequestSchema.safeParse(request([{ type: "mesh", text: "x" }])).success, false);
  assert.equal(createGenerationTaskRequestSchema.safeParse(request([{ type: "3d" }])).success, false);
});

test("resolves a Meshy retexture against the meshy declaration only with the model to texture", () => {
  const parsed = createGenerationTaskRequestSchema.parse(request(
    [
      { type: "3d", source: { type: "url", url: MODEL_URL } },
      { type: "text", text: "polished bronze" },
    ],
    { operation: "retexture", enable_pbr: true, target_formats: ["glb"] },
  ));
  assert.deepEqual(resolveGenerationRequestParameters(meshy(), parsed), {
    operation: "retexture",
    poll_interval: 5,
    max_wait: 3600,
    enable_pbr: true,
    target_formats: ["glb"],
  });
  const textOnly = createGenerationTaskRequestSchema.parse(request([{ type: "text", text: "polished bronze" }]));
  assert.throws(() => resolveGenerationRequestParameters(meshy(), textOnly), GenerationValidationError);
});

test("validates all Kling 4.5 Preview operations using the SDK's published examples", () => {
  const model = getBuiltinGenerationModel("kling-4.5-preview");
  assert.ok(model?.examples);

  const operations = model.examples.map(({ request: example }) => {
    const parsed = createGenerationTaskRequestSchema.parse({ ...request([]), ...example });
    return resolveGenerationRequestParameters(model, parsed)?.operation;
  });
  assert.deepEqual(operations, ["text-to-video", "image-to-video", "draft-to-video"]);

  const spaceId = request([]).spaceId;
  for (const parameters of [
    { operation: "text-to-video", duration: 3 },
    { operation: "image-to-video", duration: 3 },
    { operation: "draft-to-video" },
    { operation: "draft-to-video", draft_id: "task_exampleDraftId", resolution: "480p" },
  ]) {
    const parsed = createGenerationTaskRequestSchema.parse({ spaceId, model: model.model, content: [], parameters });
    assert.throws(() => resolveGenerationRequestParameters(model, parsed), GenerationValidationError);
  }

  const imageModel = getBuiltinGenerationModel("gpt-image-2");
  assert.ok(imageModel);
  const emptyImageRequest = createGenerationTaskRequestSchema.parse({ spaceId, model: imageModel.model, content: [] });
  assert.throws(() => resolveGenerationRequestParameters(imageModel, emptyImageRequest), GenerationValidationError);
});
