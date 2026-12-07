import assert from "node:assert/strict";
import { test } from "node:test";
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
