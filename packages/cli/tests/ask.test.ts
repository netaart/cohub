import assert from "node:assert/strict";
import { test } from "node:test";
import type { DecisionQuestion } from "@neta-art/cohub";
import { parseAnswers } from "../src/commands/ask.js";

const rating: Record<string, DecisionQuestion> = {
  rating: { type: "score", instructions: "Rate 1 to 5", criteria: ["1", "2", "3", "4", "5"] },
};
const urgency: Record<string, DecisionQuestion> = {
  urgency: { type: "score", instructions: "How urgent?", criteria: ["10", "20", "30"] },
};
const quality: Record<string, DecisionQuestion> = {
  quality: { type: "score", instructions: "Quality", criteria: ["low", "medium", "high"] },
};

test("score answers accept a numeric label that is not a valid index", () => {
  assert.deepEqual(parseAnswers(rating, ["rating=5"], []), { rating: { type: "score", score: 4 } });
  assert.deepEqual(parseAnswers(urgency, ["urgency=30"], []), { urgency: { type: "score", score: 2 } });
});

test("score answers still accept an index or a label", () => {
  assert.deepEqual(parseAnswers(quality, ["quality=1"], []), { quality: { type: "score", score: 1 } });
  assert.deepEqual(parseAnswers(quality, ["quality=high"], []), { quality: { type: "score", score: 2 } });
  assert.deepEqual(parseAnswers(rating, ["rating=0"], []), { rating: { type: "score", score: 0 } });
});
