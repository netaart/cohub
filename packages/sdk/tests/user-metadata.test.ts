import assert from "node:assert/strict";
import test from "node:test";
import { createCohubClient } from "../dist/index.js";

test("non-finite metadata numbers cannot become deletions", () => {
  const client = createCohubClient({ baseUrl: "https://api.example.com" });
  assert.throws(() => client.user.updateMetadata({ namespace: "neta-studio", public: { position: NaN } }), /finite/);
});
