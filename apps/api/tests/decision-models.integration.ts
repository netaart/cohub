import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { ResolvedDecisionModel } from "@cohub/infra/config-runtime/decisions";

process.env.LOG_LEVEL = "silent";

const connection = { baseUrl: "https://router.test", apiKey: "secret", headers: { "x-upstream": "secret" } };
const models: ResolvedDecisionModel[] = [
  { provider: "cohub", id: "legacy", name: "Legacy", hidden: true, input: ["text"], maxImages: 0, ...connection },
  { provider: "cohub", id: "luna", name: "Luna", hidden: false, input: ["text", "image"], maxImages: 128, ...connection },
];

mock.module("../src/lib/middleware.js", { namedExports: {
  useAuth: () => ({ uuid: "user-1" }),
  authzDenied: (c: { json: (body: unknown, status: number) => Response }) => c.json({ message: "forbidden" }, 403),
} });
mock.module("../src/permissions.js", { namedExports: { hasPermission: async () => true } });
mock.module("../src/redis.js", { namedExports: { redisCommandClient: {} } });
mock.module("../src/db/index.js", { namedExports: { db: {} } });
mock.module("../src/generations/declarations.js", { namedExports: { loadGenerationDeclarations: async () => [] } });
mock.module("../src/decisions/models.js", { namedExports: { loadDecisionModels: async () => models } });
mock.module("../src/model-offers.js", { namedExports: {
  priceModelListing: async (_userId: string, items: unknown[]) => items.map((_, index) => ({
    offer: index === 1 ? { multiplier: 0.5, ruleKey: "launch", endsAt: null, announce: false } : null,
    quota: null,
  })),
} });

const { default: router } = await import("../src/routes/models.route.js");

test("lists decision models with the default marked and no upstream credentials", async () => {
  const response = await router.request("/?modelType=decision");
  assert.equal(response.status, 200);
  const body = await response.json() as { models: Array<Record<string, unknown>> };
  assert.deepEqual(body.models, [
    { provider: "cohub", id: "legacy", name: "Legacy", hidden: true, input: ["text"], maxImages: 0, default: false, offer: null },
    {
      provider: "cohub",
      id: "luna",
      name: "Luna",
      hidden: false,
      input: ["text", "image"],
      maxImages: 128,
      default: true,
      offer: { multiplier: 0.5, ruleKey: "launch", endsAt: null, announce: false },
    },
  ]);
});
