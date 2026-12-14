import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { redactUrl, withoutUrlSecrets } from "./filtering.js";
import { resolveOtlpTracesEndpoint } from "./provider.js";

test("resolveOtlpTracesEndpoint prefers the traces endpoint and completes a base endpoint", () => {
  assert.equal(resolveOtlpTracesEndpoint({}), undefined);
  assert.equal(
    resolveOtlpTracesEndpoint({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://collector.example/v1/traces/",
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.example",
    }),
    "https://collector.example/v1/traces",
  );
  for (const base of ["https://collector.example/", "https://collector.example/v1/traces"]) {
    assert.equal(resolveOtlpTracesEndpoint({ OTEL_EXPORTER_OTLP_ENDPOINT: base }), "https://collector.example/v1/traces", base);
  }
});

test("traced URLs lose the credentials services put in them", () => {
  assert.equal(redactUrl("https://api.telegram.org/bot123456:AAE-x_y/sendMessage"), "https://api.telegram.org/bot<redacted>/sendMessage");
  assert.equal(redactUrl("https://api.telegram.org/file/bot123456:AAE-x_y/photos/a.jpg"), "https://api.telegram.org/file/bot<redacted>/photos/a.jpg");
  assert.equal(redactUrl("https://oapi.dingtalk.com/media/upload?access_token=abc&type=file"), "https://oapi.dingtalk.com/media/upload?access_token=<redacted>&type=file");
  assert.equal(redactUrl("https://api.example/v1/items?page=2"), "https://api.example/v1/items?page=2");
});

test("an exported span keeps everything but the credential in its URL", () => {
  const span = { name: "POST", attributes: { "url.full": "https://api.telegram.org/bot1:AAA/getMe", "http.request.method": "POST" } } as unknown as ReadableSpan;
  const exported = withoutUrlSecrets(span);
  assert.equal(exported.name, "POST");
  assert.deepEqual(exported.attributes, { "url.full": "https://api.telegram.org/bot<redacted>/getMe", "http.request.method": "POST" });
  assert.equal(span.attributes["url.full"], "https://api.telegram.org/bot1:AAA/getMe");
  const plain = { name: "GET", attributes: { "url.full": "https://cohub.live/" } } as unknown as ReadableSpan;
  assert.equal(withoutUrlSecrets(plain), plain);
});
