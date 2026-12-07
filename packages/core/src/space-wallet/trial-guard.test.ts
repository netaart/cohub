import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import { createBlankTestDatabase } from "../../../../scripts/test/database.mjs";
import { createTrialCreditGuard } from "./trial-guard.js";

const SPACE = "11111111-1111-4111-8111-111111111111";
const APP_TURN = "22222222-2222-4222-8222-222222222222";
const DELEGATED_TURN = "33333333-3333-4333-8333-333333333333";
const OTHER_SPACE_TURN = "44444444-4444-4444-8444-444444444444";
const OTHER_USER_TURN = "66666666-6666-4666-8666-666666666666";
const FORGED_TURN = "77777777-7777-4777-8777-777777777777";

const grant = (grantKind: string, sourceType: string, status = "active") => ({ grantKind, sourceType, status });
const GRANTS: Record<string, ReturnType<typeof grant>[]> = {
  signup: [grant("plan_period", "default_plan_period")],
  buyer: [grant("plan_period", "default_plan_period"), grant("purchased", "order", "depleted")],
  subscriber: [grant("plan_period", "subscription_paid_period", "expired")],
};

async function setup() {
  const engine = await createBlankTestDatabase();
  await engine.exec(`CREATE SCHEMA v2;
    CREATE TABLE v2.spaces (id uuid PRIMARY KEY, user_uuid varchar(255) NOT NULL);
    CREATE TABLE v2.session_turns (id uuid PRIMARY KEY, user_uuid varchar(255), execution_kind varchar(32) NOT NULL, meta jsonb);`);
  await engine.query("INSERT INTO v2.spaces (id, user_uuid) VALUES ($1, 'owner')", [SPACE]);
  const auth = (type: string, spaceId: string, extra: Record<string, unknown> = {}) => ({ context: { kind: "public_api", auth: { type, appId: "app", spaceId, ...extra } } });
  for (const [id, userUuid, kind, meta] of [
    [APP_TURN, "signup", "agent", auth("app_session", SPACE)],
    [DELEGATED_TURN, "signup", "agent", auth("delegated_prompt", SPACE, { source: "app_session" })],
    [OTHER_SPACE_TURN, "signup", "agent", auth("app_session", "55555555-5555-4555-8555-555555555555")],
    [OTHER_USER_TURN, "player", "agent", auth("app_session", SPACE)],
    [FORGED_TURN, "signup", "direct_generation", auth("app_session", SPACE)],
  ] as const) await engine.query("INSERT INTO v2.session_turns (id, user_uuid, execution_kind, meta) VALUES ($1, $2, $3, $4)", [id, userUuid, kind, meta]);

  const billingCalls: string[] = [];
  const cache = new Map<string, string>();
  const guard = createTrialCreditGuard({
    db: drizzle(engine) as unknown as Parameters<typeof createTrialCreditGuard>[0]["db"],
    billing: {
      async getCreditStatus(input) {
        billingCalls.push(input.userId);
        assert.equal(input.grants, "all");
        return { netUsd: 1, globalAvailableUsd: 0, groups: [{ grants: GRANTS[input.userId] ?? [] }] } as never;
      },
    },
    cache: {
      async get(key) { return cache.get(key) ?? null; },
      async set(key, value) { cache.set(key, value); },
      async del(key) { cache.delete(key); },
    },
  });
  return { engine, guard, billingCalls };
}

test("free signup credit pays only in its owner's Spaces, through the user's own App Turns, or once the account has paid", async () => {
  const { engine, guard, billingCalls } = await setup();
  try {
    const allows = (userId: string, extra: Record<string, unknown> = {}) => guard.allows({ userId, spaceId: SPACE, source: "session_prompt", ...extra });
    assert.equal(await allows("owner"), true);
    assert.deepEqual(billingCalls, []);

    assert.equal(await allows("signup"), false);
    assert.equal(await allows("signup", { appId: "app" }), true);
    assert.equal(await allows("signup", { turnId: APP_TURN }), true);
    assert.equal(await allows("signup", { turnId: DELEGATED_TURN }), true);
    assert.equal(await allows("signup", { turnId: OTHER_SPACE_TURN }), false);
    assert.equal(await allows("signup", { turnId: OTHER_USER_TURN }), false);
    assert.equal(await allows("signup", { turnId: FORGED_TURN }), false);
    assert.equal(await allows("buyer"), true);
    assert.equal(await allows("subscriber"), true);
    assert.equal(await allows("buyer"), true);

    assert.deepEqual(billingCalls, ["signup", "buyer", "subscriber"]);
  } finally { await engine.close(); }
});
