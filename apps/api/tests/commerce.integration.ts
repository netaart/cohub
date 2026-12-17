import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import * as billing from "@cohub/billing";
import * as schema from "@cohub/db";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDatabase } from "../../../scripts/test/database.mjs";
import { BillingApiError } from "../src/lib/billing-api-error.js";

process.env.LOG_LEVEL = "silent";
const client = await createTestDatabase();
after(() => client.close());
const db = drizzle(client, { schema });
const spaceId = crypto.randomUUID();
const businessKey = "shop";
await db.insert(schema.spaceCommerceBusinesses).values({ spaceId, billingBusinessKey: businessKey });

let admin: object;
mock.module("../src/db/index.js", { exports: { db } });
mock.module("../src/config.js", { exports: {
  config: { talesofaiBillingBaseUrl: "https://billing.test", talesofaiBillingAdminApiKey: "test" },
} });
mock.module("@cohub/billing", { exports: {
  ...billing,
  billingOperations: { getFeatureEntitlement: () => ({ enabled: true }) },
  createTalesofaiCommerceSdk: () => ({ admin }),
} });
const user = { uuid: "owner" };
mock.module("../src/lib/middleware.js", { exports: {
  useAuth: () => user, getOptionalAuth: () => user, requireValidId: () => true,
  authzDenied: () => new Response(null, { status: 403 }), getExecutionPrincipal: () => null,
} });
mock.module("../src/permissions.js", { exports: { hasPermission: () => true } });
mock.module("../src/user-profiles.js", { exports: { fallbackPublicUserProfile() {}, getProfilesByUuids() {} } });
mock.module("../src/app-promotion-events.js", { exports: { recordResolvedAppPromotionEvent() {}, resolvePublishedAppPromotion() {} } });

const { default: spaces } = await import("../src/routes/spaces/commerce.route.js");
const { createAppCommerceRouter } = await import("../src/routes/app-commerce.route.js");
const { buildCohubBalanceBenefitKey } = await import("../src/lib/space-commerce-balance.js");
const apps = createAppCommerceRouter("apps");
const post = (body: object) => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("recovering a missing business mapping preserves the Billing business status", async () => {
  const id = crypto.randomUUID();
  await db.insert(schema.spaces).values({ id, userUuid: user.uuid, name: "Shop" });
  const create = mock.fn(() => ({ status: "disabled" }));
  admin = { businesses: { create } };
  const response = await spaces.request(`/${id}/commerce/setup`, post({}));
  assert.equal(response.status, 200);
  assert.deepEqual(create.mock.calls[0]?.arguments, [{
    key: `cohub_space_${id}`, name: `Cohub Space · Shop · ${id.slice(0, 8)}`,
  }]);
});

test("App commerce omits store products from resolution and rejects direct purchase", async () => {
  const id = crypto.randomUUID();
  await db.insert(schema.spaces).values({ id: spaceId, userUuid: user.uuid, name: "Storefront" });
  await db.insert(schema.apps).values({
    id, spaceId, userUuid: user.uuid, slug: "shop", status: "published", targetType: "url", targetRef: "https://shop.test",
  });
  admin = {
    products: {
      get: ({ product_key: key }: { product_key: string }) => ({
        key, status: "active", visibility: "public", billing_type: "one_time", billing_channel: key,
      }),
      listBenefits: () => [],
    },
    benefits: { list: () => ({ items: [], pagination: { has_more: false } }) },
  };
  const path = `/apps/${id}/commerce`;
  const resolved = await apps.request(`${path}/products/resolve`, post({ productKeys: ["store", "billing"] }));
  assert.equal(resolved.status, 200);
  assert.deepEqual((await resolved.json()).products.map((p: billing.Product) => p.key), ["billing"]);
  const purchase = await apps.request(`${path}/purchase`, post({ productKey: "store" }));
  assert.equal(purchase.status, 400);
  assert.deepEqual(await purchase.json(), { message: "product is not available" });
});

const pack = { key: "pack", name: "Pack", amountUsd: 10, cohubBalanceUsd: 5 };
const benefitKey = buildCohubBalanceBenefitKey(pack.key, pack.cohubBalanceUsd);

test("Balance provisioning binds in draft, then saves metadata and the requested state", async () => {
  for (const status of ["draft", "active"]) {
    const calls: string[] = [];
    admin = {
      products: {
        create: (product: billing.Product) => {
          calls.push(`create ${product.status} ${product.visibility}`);
          return product;
        },
        bindBenefit: () => calls.push("bind"),
        update: ({ patch }: { patch: billing.Product }) => {
          calls.push(`update ${patch.status} ${patch.visibility}`);
          assert.deepEqual(patch.meta?.cohub_bound_benefit_keys, [benefitKey]);
          assert.partialDeepStrictEqual(patch.meta?.cohub_balance, { benefit_key: benefitKey });
          return patch;
        },
      },
      benefits: { create: (benefit: billing.Benefit) => benefit },
    };
    const result = await spaces.request(`/${spaceId}/commerce/products`, post({ ...pack, status }));
    assert.equal(result.status, 200);
    assert.deepEqual(calls, ["create draft public", "bind", `update ${status} public`]);
  }
});

test("Balance compensation unbinds before archiving and preserves reused Benefits", async () => {
  for (const failure of ["bind", "update", "reused"]) {
    const calls: string[] = [];
    const conflict = new BillingApiError({ status: 409, message: "Conflict" });
    let benefit: billing.Benefit;
    admin = {
      products: {
        create: (product: billing.Product) => product,
        bindBenefit: () => { if (failure === "bind") throw conflict; },
        unbindBenefit: (binding: { product_key: string; benefit_key: string }) => {
          calls.push(`unbind ${binding.product_key} ${binding.benefit_key}`);
          if (failure === "bind") throw new BillingApiError({ status: 404, message: "Not bound" });
        },
        update: ({ product_key, patch }: { product_key: string; patch: billing.Product }) => {
          if (patch.status !== "archived") throw conflict;
          calls.push(`archive product ${product_key}`);
        },
      },
      benefits: {
        create: (input: billing.Benefit) => {
          benefit = input;
          if (failure === "reused") throw conflict;
          return benefit;
        },
        get: () => benefit,
        update: ({ benefit_key, patch }: { benefit_key: string; patch: billing.Benefit }) =>
          calls.push(`${patch.status} benefit ${benefit_key}`),
      },
    };
    const result = await spaces.request(`/${spaceId}/commerce/products`, post(pack));
    assert.equal(result.status, 409);
    assert.deepEqual(calls, [
      `unbind pack ${benefitKey}`, "archive product pack",
      ...(failure === "reused" ? [] : [`archived benefit ${benefitKey}`]),
    ]);
  }
});
