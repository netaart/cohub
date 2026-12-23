import assert from "node:assert/strict";
import { test } from "node:test";
import { readUsageReason, tagUsageReason } from "./reason.js";

const hook = (path: string) => ({ kind: "hook" as const, id: `11111111-1111-4111-8111-111111111111:${path}` });

test("an attribution too long for the billing reason is dropped, never the actor or the pricing", () => {
  const text = "LLM usage p/claude [list=0.1;x=0.5]";
  const short = { actorUserId: "user", attribution: hook("钩子.yml") };
  assert.deepEqual(readUsageReason(tagUsageReason(short, text)), { ...short, text });

  const long = tagUsageReason({ actorUserId: "user", attribution: hook(`${"钩".repeat(110)}.yml`) }, text);
  assert.equal(long, `actor_user_id=user; ${text}`);
});
