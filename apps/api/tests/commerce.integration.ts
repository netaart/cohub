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

test("App commerce excludes store products and gift cards from resolution and direct purchase", async () => {
  const id = crypto.randomUUID();
  await db.insert(schema.spaces).values({ id: spaceId, userUuid: user.uuid, name: "Storefront" });
  await db.insert(schema.apps).values({
    id, spaceId, userUuid: user.uuid, slug: "shop", status: "published", targetType: "url", targetRef: "https://shop.test",
  });
  admin = {
    products: {
      get: ({ product_key: key }: { product_key: string }) => ({
        key, status: "active", visibility: "public", billing_type: "one_time",
        billing_channel: key === "store" ? "store" : "billing", meta: { giftCard: key === "gift" },
      }),
      listBenefits: () => [],
    },
    benefits: { list: () => ({ items: [], pagination: { has_more: false } }) },
  };
  const path = `/apps/${id}/commerce`;
  const resolved = await apps.request(`${path}/products/resolve`, post({ productKeys: ["store", "gift", "billing"] }));
  assert.equal(resolved.status, 200);
  assert.deepEqual((await resolved.json()).products.map((p: billing.Product) => p.key), ["billing"]);
  for (const productKey of ["store", "gift"]) {
    const purchase = await apps.request(`${path}/purchase`, post({ productKey }));
    assert.equal(purchase.status, 400);
    assert.deepEqual(await purchase.json(), { message: "product is not available" });
  }
});

const pack = { key: "pack", name: "Pack", amountUsd: 10, cohubBalanceUsd: 5 };
const benefitKey = buildCohubBalanceBenefitKey(pack.key, pack.cohubBalanceUsd);
const binding = {
  benefit_key: benefitKey,
  benefit: {
    key: benefitKey, type: "credits", status: "active",
    config: { scope: "global", token_type: "usd_micro_cent", grant_kind: "purchased", amount: 500_000_000 },
  },
};
const draft = {
  key: pack.key, amount: 1000, currency: "USD", status: "draft",
  meta: { cohub_balance: { version: 1, benefit_key: benefitKey, amount_minor: 500, policy_version: "balance-bundle-v1" } },
};

test("generic management rejects global or Balance credits without a product descriptor", async () => {
  const path = `/${spaceId}/commerce`;
  for (const config of [{ scope: "global", token_type: "other" }, { scope: "business", token_type: "usd_micro_cent" }]) {
    const mutate = mock.fn();
    admin = {
      benefits: { get: () => ({ ...binding.benefit, config }), update: mutate },
      products: { listProductsByBenefit: () => [], bindBenefit: mutate, unbindBenefit: mutate },
    };
    const keys = { productKey: "other", benefitKey };
    assert.equal((await spaces.request(`${path}/product-benefits`, post(keys))).status, 403);
    assert.equal((await spaces.request(`${path}/product-benefits?${new URLSearchParams(keys)}`, { method: "DELETE" })).status, 403);
    assert.equal((await spaces.request(`${path}/benefits/${benefitKey}`, { ...post({ status: "archived" }), method: "PATCH" })).status, 403);
    assert.equal(mutate.mock.callCount(), 0);
  }
});

test("Balance activation requires a valid live binding and descriptor", async () => {
  const activate = () => spaces.request(`/${spaceId}/commerce/products/pack`, { ...post({ status: "active" }), method: "PATCH" });
  const update = mock.fn(() => ({ ...draft, status: "active" }));
  let product: Partial<billing.Product> = draft;
  let bindings: typeof binding[] = [];
  admin = { products: { get: () => product, listBenefits: () => bindings, update } };
  assert.equal((await activate()).status, 409);
  bindings = [{ ...binding, benefit: { ...binding.benefit, status: "archived" } }];
  assert.equal((await activate()).status, 409);
  product = { ...draft, meta: {} };
  bindings = [binding];
  assert.equal((await activate()).status, 409);
  assert.equal(update.mock.callCount(), 0);
  bindings = [];
  assert.equal((await activate()).status, 200);
  product = draft;
  bindings = [binding];
  assert.equal((await activate()).status, 200);
  assert.equal(update.mock.callCount(), 2);
});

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
  for (const failure of ["bind", "update", "reused", "unbound"]) {
    const calls: string[] = [];
    const conflict = new BillingApiError({ status: 409, message: "Conflict" });
    let benefit: billing.Benefit;
    admin = {
      products: {
        create: (product: billing.Product) => product,
        get: () => failure === "unbound" ? { ...draft, status: "active" } : draft,
        listBenefits: () => [],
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

test("a timed-out publish never tears down a valid or unverified active Balance product", async () => {
  let thrown = new BillingApiError({ status: 504, message: "Timeout" });
  const compensate = mock.fn();
  const products = {
    create: (product: billing.Product) => product,
    bindBenefit: () => {},
    get: () => ({ ...draft, status: "active" }),
    listBenefits: () => [binding],
    update: ({ patch }: { patch: billing.Product }) => {
      if (patch.status === "archived") return compensate();
      throw thrown;
    },
    unbindBenefit: compensate,
  };
  admin = { products, benefits: { create: (benefit: billing.Benefit) => benefit, update: compensate } };
  const publish = () => spaces.request(`/${spaceId}/commerce/products`, post(pack));
  assert.equal((await publish()).status, 502);
  products.get = () => draft as never;
  assert.equal((await publish()).status, 502);
  for (const status of [408, 499]) {
    thrown = new BillingApiError({ status, message: "Indeterminate timeout" });
    assert.notEqual((await publish()).status, 200);
  }
  thrown = new BillingApiError({ status: 504, message: "Timeout" });
  products.listBenefits = () => { throw thrown; };
  assert.equal((await publish()).status, 502);
  assert.equal(compensate.mock.callCount(), 0);
});
