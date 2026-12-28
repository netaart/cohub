import assert from "node:assert/strict";
import test from "node:test";
import { approvalDelivery } from "./feishu-approval-webhook.js";

test("Feishu verification and retries stay scoped to the addressed approval hook", () => {
  const token = "verification-token";
  const challenge = approvalDelivery("finance", { token, type: "url_verification", challenge: "nonce" });
  assert.equal(challenge?.challenge, "nonce");
  const event = { app_id: "app", type: "approval_task", approval_code: "a", instance_code: "i", task_id: "t", status: "PENDING", user_id: "private" };
  const request = { token, type: "event_callback", uuid: "delivery", event };
  const result = approvalDelivery("finance", request);
  assert.ok(result?.eventId);
  for (const operate_time of [1502199207000, "1502199207000"]) {
    assert.equal(approvalDelivery("finance", { ...request, event: { ...event, operate_time } })?.body?.operateTime, "1502199207000");
  }
  assert.equal(result.secret, challenge?.secret);
  assert.equal(result.body.type, "approval.task_changed");
  assert.doesNotMatch(JSON.stringify(result), /verification-token|private/);
  assert.equal(approvalDelivery("finance", request)?.eventId, result.eventId);
  assert.notEqual(approvalDelivery("other", request)?.eventId, result.eventId);
  assert.notEqual(approvalDelivery("finance", { ...request, token: "wrong" })?.secret, result.secret);
  assert.equal(approvalDelivery("finance", { ...request, event: { ...event, type: "approval_instance" } })?.body?.type, "approval.instance_changed");
  assert.equal(approvalDelivery("finance", { ...request, token: undefined }), null);
});
