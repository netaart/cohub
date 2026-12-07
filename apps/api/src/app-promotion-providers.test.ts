import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMetaPromotionPayload } from "./app-promotion-meta-payload.js";

const event = {
  eventKey: "ready" as const,
  eventId: "event-1",
  appId: "work-1",
  promotionId: "promotion-1",
};

describe("buildMetaPromotionPayload", () => {
  it("includes test_event_code only when one is configured", () => {
    const payload = buildMetaPromotionPayload({
      eventName: "ViewContent",
      eventTime: 1_700_000_000,
      event,
      userData: {},
      customData: {},
    });

    assert.equal("test_event_code" in payload, false);
    assert.deepEqual(payload.data[0]?.custom_data, {
      content_ids: ["work-1"],
      content_type: "product",
    });

    const tested = buildMetaPromotionPayload({
      eventName: "ViewContent",
      eventTime: 1_700_000_000,
      event,
      sourceUrl: "https://cohub.neta.art/work?cohub_campaign=promotion-1",
      userData: { client_user_agent: "test-agent" },
      customData: { content_ids: ["product-1"], content_type: "product" },
      testEventCode: "TEST89717",
    });

    assert.equal(tested.test_event_code, "TEST89717");
    assert.equal(tested.data[0]?.event_id, "event-1");
    assert.equal(
      tested.data[0]?.event_source_url,
      "https://cohub.neta.art/work?cohub_campaign=promotion-1",
    );
  });
});
