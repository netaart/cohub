import assert from "node:assert/strict";
import test from "node:test";
import { OutboundDeliveryUnknownError } from "../base.js";
import { WeChatApiError, sendWeChatTextMessage } from "./api.js";

test("sendmessage separates success, rejection and unknown outcomes", async (t) => {
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const send = (body: string) => {
    globalThis.fetch = async () => new Response(body);
    return sendWeChatTextMessage({ baseUrl: "", token: "token", to: "peer", text: "hi", contextToken: "context" });
  };

  for (const body of ["{}", '{"message_id":7451234567890123456}', '{"ret":0}']) assert.ok((await send(body)).externalMessageId);
  await assert.rejects(send('{"ret":-14}'), (error) => error instanceof WeChatApiError && error.sessionExpired);
  for (const body of ["", "<html>", '{"ret":"0"}']) await assert.rejects(send(body), OutboundDeliveryUnknownError);
});
