import assert from "node:assert/strict";
import { test } from "node:test";
import type { VoiceCallServerMessage } from "@cohub/protocol";
import { type VoiceCallRound, VoiceCallRounds } from "./rounds.js";

const setup = () => {
  const sent: VoiceCallServerMessage[] = [];
  const audio: string[] = [];
  const recorded: Array<Omit<VoiceCallRound, "startedAt">> = [];
  const rounds = new VoiceCallRounds({
    send: (message) => sent.push(message),
    audio: (pcm) => audio.push(pcm.toString()),
    record: async ({ startedAt: _, ...round }) => {
      recorded.push(round);
      return { turnId: `turn-${recorded.length}` };
    },
    onRecordError: (error) => assert.fail(String(error)),
    delegate: async () => ({ delegated: false, result: "" }),
    callTool: () => "",
    returnToolResult: () => undefined,
    speak: () => undefined,
  });
  return { rounds, sent, audio, recorded };
};

test("speaking over a reply interrupts it, flushes playback and drops its late audio", async () => {
  const { rounds, sent, audio, recorded } = setup();
  rounds.handle({ type: "user.started", itemId: "q1" });
  rounds.handle({ type: "user.text", itemId: "q1", text: "讲讲长城", final: true });
  rounds.handle({ type: "reply.delta", questionId: "q1", text: "长城始建于" });
  rounds.handle({ type: "reply.audio", questionId: "q1", audio: Buffer.from("a1") });
  rounds.handle({ type: "user.started", itemId: "q2" });
  rounds.handle({ type: "reply.audio", questionId: "q1", audio: Buffer.from("late") });
  rounds.handle({ type: "user.text", itemId: "q2", text: "停一下", final: true });
  rounds.handle({ type: "reply.text", questionId: "q2", text: "好的。" });
  rounds.handle({ type: "reply.done", questionId: "q2" });
  await rounds.end();

  assert.ok(sent.some((message) => message.type === "interrupted"));
  assert.deepEqual(audio, ["a1"]);
  assert.deepEqual(recorded, [
    { itemId: "q1", userText: "讲讲长城", replyText: "长城始建于", interrupted: true },
    { itemId: "q2", userText: "停一下", replyText: "好的。", interrupted: false },
  ]);
});

