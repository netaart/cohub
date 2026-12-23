import assert from "node:assert/strict";
import { test } from "node:test";
import { createGenerationClient, getBuiltinGenerationModel } from "@neta-art/generation";
import { createGenerationTaskFetch, type GenerationSubmission } from "../src/generation-task-fetch.js";

function captureFetch() {
  const requests: Request[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return Response.json({ data: [{ url: "https://media.example/result.png" }] });
  };
  return { requests, fetchFn };
}

test("generation SDK sends the task header without changing authorization or payload", async () => {
  const { requests, fetchFn } = captureFetch();
  const model = getBuiltinGenerationModel("gpt-image-2");
  assert.ok(model);
  const client = createGenerationClient({
    models: [model],
    includeBuiltinModels: false,
    apiKey: "test-key",
    fetch: createGenerationTaskFetch("task-1", { fetchFn }),
  });
  await client.generateResult({ model: model.model, content: [{ type: "text", text: "A tree" }] });

  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.url, "https://router.neta.art/v1/images/generations");
  assert.equal(request.headers.get("x-cohub-task-id"), "task-1");
  assert.equal(request.headers.get("authorization"), "Bearer test-key");
  assert.equal(request.headers.get("content-type"), "application/json");
  assert.equal((await request.json()).prompt, "A tree");
  assert.equal(request.redirect, "error");
});

test("a requeued task polls its submission through gateway errors instead of submitting again", async () => {
  const submitUrl = "https://router.neta.art/v1/video/generations";
  const methods: string[] = [];
  let saved: GenerationSubmission | null = null;
  const run = async (previous: GenerationSubmission | null, polls: Response[]) => {
    const taskFetch = createGenerationTaskFetch("task-1", {
      pollRetryDelaysMs: [0],
      submissions: { previous, save: async (submission) => { saved = submission; } },
      fetchFn: async (input, init) => {
        const { method } = new Request(input, init);
        methods.push(method);
        return method === "POST" ? Response.json({ id: "provider-1" }, { status: 202 }) : polls.shift() as Response;
      },
    });
    const submission = await taskFetch(submitUrl, { method: "POST" });
    const poll = await taskFetch(`${submitUrl}/provider-1`);
    return [submission.status, await submission.json(), poll.status];
  };

  assert.deepEqual(await run(null, [Response.json({})]), [202, { id: "provider-1" }, 200]);
  assert.deepEqual(await run(saved, [new Response(null, { status: 503 }), Response.json({})]), [202, { id: "provider-1" }, 200]);
  assert.deepEqual(methods, ["POST", "GET", "GET", "GET"]);
});
