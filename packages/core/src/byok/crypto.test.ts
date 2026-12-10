import assert from "node:assert/strict";
import { test } from "node:test";
import { createByokSecretBox } from "./crypto.js";

test("opens credentials sealed before the secret box was shared", () => {
  const sealed = "v1.IGHe8850nO1CaPvvW-H9IP6IOsJdKLYaW3PHB7M6nl0vhuVgI3cQ4O6wu8oqDwATB8_WOqD4AY49";
  const box = createByokSecretBox("fixture-app-key");
  assert.equal(box.open(sealed, { userId: "u1", name: "main" }), "{\"type\":\"oauth\",\"access\":\"a\"}");
  assert.throws(() => box.open(sealed, { userId: "u1", name: "other" }));
});
