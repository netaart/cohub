import assert from "node:assert/strict";
import { test } from "node:test";
import { createTalesofaiBillingOperations } from "../../src/client.js";
import { checkoutLockRedisRef } from "../../src/runtime.js";

test("Apple shelf visibility is independent of direct purchases and customer-scoped receipts", async (t) => {
  const cache = new Map<string, string>();
  const previousRedis = checkoutLockRedisRef.current;
  t.after(() => { checkoutLockRedisRef.current = previousRedis; });
  checkoutLockRedisRef.current = {
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => { cache.set(key, value); return "OK"; },
  } as typeof previousRedis;

  const pages: string[] = [];
  const pack = { id: "pack", iap_product_id: "live.cohub.ios.balance.small", billing_type: "one_time", billing_interval_count: 1, purchasable: true };
  const targeted = { ...pack, id: "private", iap_product_id: "live.cohub.ios.private" };
  const archived = { ...pack, id: "old", iap_product_id: "live.cohub.ios.old", billing_type: "recurring", purchasable: false };
  const keys: string[] = [];
  const apple = { provider: "apple_app_store", account_binding_id: "binding" };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const body = init.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams);
    if (url.pathname === "/v1/customers") {
      return Response.json({ customer: { id: `customer-${body.external_user_id}`, external_user_id: body.external_user_id } });
    }
    assert.equal(body.business_key, "cohub");
    if (url.pathname === "/v1/products") {
      pages.push(body.page);
      const first = body.page === "1";
      const items = first ? [
        { id: targeted.id, status: "active", visibility: "private" },
        { id: archived.id, status: "archived", visibility: "public" },
      ] : [{ id: pack.id, status: "active", visibility: "public" }];
      return Response.json({ items, pagination: { has_more: first } });
    }
    assert.equal(body.iap_app_id, "test-app");
    assert.equal(body.customer_id, keys.length === 2 ? "customer-b" : "customer-a");
    switch (url.pathname) {
      case "/v1/iap/catalog":
        return Response.json({ ...apple, products: [pack, targeted, archived] });
      case "/v1/iap/purchases/prepare":
        assert.equal(body.product_id, targeted.id);
        return Response.json({ ...apple, product: targeted });
      case "/v1/iap/purchases":
        assert.deepEqual(body.evidence, { type: "apple_jws", signed_transaction: "test.signed.transaction" });
        keys.push(new Headers(init.headers).get("Idempotency-Key") ?? "");
        return Response.json({ ...apple, id: "receipt", status: "processing", finish_allowed: false }, { status: 202 });
      case "/v1/iap/receipts/receipt":
        return Response.json({ ...apple, id: "receipt", status: "processed", finish_allowed: true });
      default:
        throw new Error(`Unexpected path ${url.pathname}`);
    }
  });
  const billing = createTalesofaiBillingOperations({ baseUrl: "https://billing.example.test/v1", businessKey: "cohub", adminApiKey: "test-key" });
  const scope = { appId: "test-app", userId: "a" };
  for (const purchasable of [true, false]) {
    pack.purchasable = purchasable;
    const catalog = await billing.getAppleCatalog(scope);
    assert.deepEqual(catalog.products, [{ id: pack.id, sku: pack.iap_product_id, months: null, purchasable }]);
  }
  assert.deepEqual(pages, ["1", "2"]);
  const prepared = await billing.prepareApplePurchase({ ...scope, productId: targeted.id, requestId: "request" });
  assert.equal(prepared.accountToken, "binding");
  assert.equal(prepared.sku, targeted.iap_product_id);
  const purchase = { ...scope, signedTransaction: "test.signed.transaction" };
  const pending = await billing.submitApplePurchase(purchase);
  assert.equal(pending.finishAllowed, false);
  const paid = await billing.getAppleReceipt({ ...scope, receiptId: pending.receiptId });
  assert.equal(paid.finishAllowed, true);
  await billing.submitApplePurchase(purchase);
  await billing.submitApplePurchase({ ...purchase, userId: "b" });
  assert.ok(keys[0]);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});
