import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskQuestion } from "@neta-art/cohub";
import { parseAnswers } from "../src/commands/ask.js";

const questions: Record<string, AskQuestion> = {
  go: { type: "noul", instructions: "Continue?" },
  toString: { type: "noul", instructions: "Prototype key" },
  constructor: { type: "choice", instructions: "Constructor key", criteria: { yes: "Yes", no: "No" } },
};

test("CLI answers for prototype-named question keys keep their payload", () => {
  assert.deepEqual(parseAnswers(questions, [], ["toString=use JSON"]), {
    toString: { type: "text", text: "use JSON" },
  });
  assert.deepEqual(parseAnswers(questions, ["constructor=yes"], ["constructor=note"]), {
    constructor: { type: "choice", choice: "yes", text: "note" },
  });
  assert.deepEqual(parseAnswers(questions, ["toString=no"], ["toString=note"]), {
    toString: { type: "noul", noul: false, text: "note" },
  });
});

test("CLI answers accept a question key named __proto__", () => {
  const proto: Record<string, AskQuestion> = Object.fromEntries([
    ["__proto__", { type: "noul", instructions: "Prototype key" }],
  ] as const);
  assert.deepEqual(parseAnswers(proto, ["__proto__=yes"], []), {
    ["__proto__"]: { type: "noul", noul: true },
  });
});
