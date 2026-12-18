import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
// biome-ignore lint/style/noRestrictedImports: This SDK-only contract test checks the installed webhook schema.
import { OutboundWebhookOrderFulfillmentSources } from "@talesofai-billing/sdk/webhooks";
import { BillingWebhookVerificationError, configureBillingRuntime, parseBillingWebhook } from "../../src/index.js";

const key = randomBytes(32);
const secret = `whsec_${key.toString("base64")}`;
const paidAt = "2026-11-26T08:00:00.000Z";

configureBillingRuntime({
  config: {
    talesofaiBillingBaseUrl: "https://billing.test/v1",
    talesofaiBillingBusinessKey: "cohub",
    talesofaiBillingAdminApiKey: "admin",
    talesofaiBillingWebhookSecret: secret,
  },
});

const product = { id: randomUUID(), key: "addon_10", name: "Credits" };
const envelope = <T extends { object: { id: string } }>(type: string, resource: "order" | "subscription", data: T, businessKey = "cohub") => ({
  id: randomUUID(),
  type,
  api_version: "2026-08-21",
  timestamp: paidAt,
  environment: "test",
  business: { id: randomUUID(), key: businessKey },
  customer: { id: randomUUID(), external_user_id: "user-1" },
  resource: { type: resource, id: data.object.id, version: null },
  data,
});

const orderPaid = (overrides: { paid?: number; source?: string; reason?: string; businessKey?: string } = {}) =>
  envelope(
    "order.paid",
    "order",
    {
      object: {
        id: randomUUID(),
        status: "paid",
        product,
        amount_snapshot: 1000,
        discount_amount_snapshot: 1000 - (overrides.paid ?? 1000),
        paid_amount_snapshot: overrides.paid ?? 1000,
        currency_snapshot: "USD",
        paid_at: paidAt,
        billing_reason: overrides.reason ?? "purchase",
        fulfillment_source: overrides.source ?? "checkout",
      },
    },
    overrides.businessKey,
  );

const currentOrder = (source: string, reason = "purchase") => {
  const event = orderPaid({ source, reason });
  const linked = reason !== "purchase";
  const upgrade = reason === "subscription_update";
  const object = {
    ...event.data.object,
    subscription_id: linked ? randomUUID() : null,
    paid_period_id: linked ? randomUUID() : null,
    iap: null,
    provider_financial_snapshot: null,
    ...(source === "provider_invoice" && { upgrade_id: null, transition_credit_amount_snapshot: 0 }),
    ...(upgrade && {
      amount_snapshot: 5000, discount_amount_snapshot: 1000, transition_credit_amount_snapshot: 800,
      paid_amount_snapshot: 3200, upgrade_id: randomUUID(),
    }),
  };
  return { ...event, api_version: "2026-10-20", data: { object } };
};

const iapOrderPaid = (sandbox = false) => {
  const id = randomUUID();
  const scope = { provider_key: "apple_app_store", app_id: "live.cohub.app", environment: "live" } as const;
  return {
    id: randomUUID(),
    type: "order.paid",
    api_version: "2026-10-20",
    timestamp: paidAt,
    environment: "live",
    business: { id: randomUUID(), key: "cohub" },
    customer: { id: randomUUID(), external_user_id: "user-1" },
    resource: { type: "order", id, version: 1 },
    data: {
      object: {
        id,
        status: "paid",
        product,
        amount_snapshot: 999,
        discount_amount_snapshot: 0,
        paid_amount_snapshot: 999,
        currency_snapshot: "USD",
        paid_at: paidAt,
        billing_reason: "purchase",
        fulfillment_source: "iap",
        subscription_id: null,
        paid_period_id: null,
        iap: { iap_app_id: randomUUID(), sandbox, ...scope },
        provider_financial_snapshot: {
          version: 1,
          policy: { version: 1, policy_id: "iap_transaction_v1", pricing_authority: "provider_transaction" },
          provider_scope: { config_id: "apple", ...scope },
          transaction_price: { currency: "USD", amount: "9.99" },
          source: { kind: "apple_signed_transaction", field_path: "price", observed_at: paidAt },
        },
      },
    },
  };
};

const subscriptionActivated = (overrides: { paid?: number; source?: string } = {}) => {
  const period = { start: paidAt, end: "2026-12-26T08:00:00.000Z" };
  return envelope("subscription.activated", "subscription", {
    object: {
      id: randomUUID(),
      status: "active",
      product,
      amount_snapshot: 2000,
      discount_amount_snapshot: 0,
      paid_amount_snapshot: 2000,
      currency_snapshot: "USD",
      billing_period_snapshot: "month",
      billing_interval_count_snapshot: 1,
      renewal_mode: "automatic",
      cancel_at_period_end: false,
      current_period_start: period.start,
      current_period_end: period.end,
      canceled_at: null,
      ended_at: null,
    },
    paid_period: {
      id: randomUUID(),
      period_start: period.start,
      period_end: period.end,
      paid_at: paidAt,
      billing_cycle_number: 1,
      amount_snapshot: 2000,
      discount_amount_snapshot: 2000 - (overrides.paid ?? 2000),
      paid_amount_snapshot: overrides.paid ?? 2000,
      currency: "USD",
      fulfillment_source: overrides.source ?? "provider",
    },
  });
};

const deliver = (event: { id: string }, signingKey = key) => {
  const rawBody = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", signingKey).update(`${event.id}.${timestamp}.${rawBody}`).digest("base64");
  const headers = new Headers({ "webhook-id": event.id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` });
  return parseBillingWebhook({ rawBody: new TextEncoder().encode(rawBody), headers });
};

test("paid charges carry the payer, payment time and product", async () => {
  for (const [event, paidAmountUsd] of [
    [orderPaid(), 10],
    [orderPaid({ paid: 900 }), 9],
    [orderPaid({ source: "provider_payment" }), 10],
    [orderPaid({ reason: "subscription_create" }), 10],
    [orderPaid({ reason: "subscription_cycle" }), 10],
    [currentOrder("checkout"), 10],
    [currentOrder("provider_payment"), 10],
    [subscriptionActivated(), 20],
    [iapOrderPaid(), null],
    [iapOrderPaid(true), null],
  ] as const) {
    const parsed = await deliver(event);
    assert.equal(parsed.id, event.id);
    assert.deepEqual(parsed.payment, { userId: "user-1", paidAt: new Date(paidAt), productKey: product.key, paidAmountUsd });
  }
});

test("manual subscriptions qualify only on activation, while linked IAP payments retain store semantics", async () => {
  for (const order of [currentOrder("checkout", "subscription_create"), iapOrderPaid()]) {
    const { iap, id, paid_amount_snapshot: amount } = order.data.object;
    const activation = subscriptionActivated({ source: iap ? "iap" : "provider" });
    const { object, paid_period } = activation.data;
    const price = { amount_snapshot: amount, paid_amount_snapshot: amount };
    const payment = {
      ...order,
      data: { object: { ...order.data.object, billing_reason: "subscription_create", subscription_id: object.id, paid_period_id: paid_period.id } },
    };
    const linked = {
      ...activation,
      api_version: order.api_version,
      environment: order.environment,
      business: order.business,
      customer: order.customer,
      resource: { ...activation.resource, version: order.resource.version },
      data: {
        object: { ...object, ...price, iap, renewal_mode: iap ? "automatic" : "manual", cancel_at_period_end: !iap },
        paid_period: { ...paid_period, ...price, order_id: id },
      },
    };
    const expected = { userId: "user-1", paidAt: new Date(paidAt), productKey: product.key, paidAmountUsd: iap ? null : 10 };
    assert.deepEqual((await deliver(payment)).payment, iap ? expected : null);
    assert.deepEqual((await deliver(linked)).payment, expected);
  }
});

test("subscription invoices never qualify as payments", async () => {
  for (const reason of ["subscription_create", "subscription_cycle", "subscription_update"]) {
    const order = currentOrder("provider_invoice", reason);
    if (OutboundWebhookOrderFulfillmentSources.includes("provider_invoice" as never)) {
      assert.equal((await deliver(order)).payment, null);
    } else {
      await assert.rejects(deliver(order), { code: "invalid_event_payload" });
    }
  }
});

test("redemptions, manual grants, free charges and other businesses are not payments", async () => {
  for (const event of [
    orderPaid({ source: "redemption" }),
    orderPaid({ source: "manual" }),
    orderPaid({ paid: 0 }),
    orderPaid({ businessKey: "cohub-space-wallet" }),
    subscriptionActivated({ source: "redemption" }),
    subscriptionActivated({ source: "manual" }),
    subscriptionActivated({ paid: 0 }),
  ]) {
    assert.equal((await deliver(event)).payment, null);
  }
});

test("rejects deliveries signed with another secret", async () => {
  await assert.rejects(
    deliver(orderPaid(), randomBytes(32)),
    (error) => error instanceof BillingWebhookVerificationError && error.code === "signature_verification_failed",
  );
});
