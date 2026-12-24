import assert from "node:assert/strict";
import { test } from "node:test";
import { pricedReason, readUsageReason, tagUsageReason } from "./reason.js";

test("a reason reads back as written, and only an attribution that does not fit is dropped", () => {
  const text = pricedReason("LLM usage p/m", { officialUsd: 5, discount: { multiplier: 0.5 }, quota: { covered: 6, requested: 10 } });
  const hook = (path: string) => ({ kind: "hook" as const, id: `11111111-1111-4111-8111-111111111111:${path}` });
  const tags = { actorUserId: "user", attribution: hook("钩子.yml") };
  assert.deepEqual(readUsageReason(tagUsageReason(tags, text)), {
    ...tags,
    text,
    model: { provider: "p", id: "m" },
    pricing: { listUsd: 5, multiplier: 0.5, quota: { covered: 6, requested: 10 } },
    counterparty: null,
  });
  assert.equal(tagUsageReason({ ...tags, attribution: hook("钩".repeat(110)) }, text), `actor_user_id=user; ${text}`);
});
