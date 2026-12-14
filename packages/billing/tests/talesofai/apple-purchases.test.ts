import assert from "node:assert/strict";
import { test } from "node:test";
import { createTalesofaiBillingOperations } from "../../src/client.js";

test("Apple receipts stay scoped to a customer and require explicit fulfillment before finish", async (t) => {
  const keys: string[] = [];
  const product = { id: "pack", iap_product_id: "live.cohub.ios.balance.small", billing_type: "one_time", billing_interval_count: 1, purchasable: true };
  const apple = { provider: "apple_app_store", account_binding_id: "binding" };
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const body = init.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams);
    if (url.pathname === "/v1/customers") {
      return Response.json({ customer: { id: `customer-${body.external_user_id}`, external_user_id: body.external_user_id } });
    }
    assert.equal(body.business_key, "cohub");
    assert.equal(body.iap_app_id, "test-app");
    assert.equal(body.customer_id, keys.length === 2 ? "customer-b" : "customer-a");
    switch (url.pathname) {
      case "/v1/iap/catalog":
        return Response.json({ ...apple, products: [product] });
      case "/v1/iap/purchases/prepare":
        assert.equal(body.product_id, product.id);
        return Response.json({ ...apple, product });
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
  const catalog = await billing.getAppleCatalog(scope);
  assert.deepEqual(catalog.products, [{ id: "pack", sku: product.iap_product_id, months: null, purchasable: true }]);
  const prepared = await billing.prepareApplePurchase({ ...scope, productId: "pack", requestId: "request" });
  assert.equal(prepared.accountToken, "binding");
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
