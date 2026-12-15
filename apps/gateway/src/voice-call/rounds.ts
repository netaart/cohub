import type { VoiceCallServerMessage } from "@cohub/protocol";
import type { SeeduplexEvent } from "./seeduplex.js";

export type VoiceCallRound = {
  itemId: string;
  startedAt: Date;
  userText: string;
  replyText: string;
  interrupted: boolean;
};

type Round = VoiceCallRound & { replying: boolean; done: boolean };

export type VoiceCallRoundsOutput = {
  send(message: VoiceCallServerMessage): void;
  audio(pcm: Buffer): void;
  record(round: VoiceCallRound): Promise<{ turnId: string }>;
  onRecordError(error: unknown): void;
};

export class VoiceCallRounds {
  private current: Round | null = null;
  private audible = false;
  private recording: Promise<void> = Promise.resolve();
  recorded = 0;

  constructor(private readonly output: VoiceCallRoundsOutput, private readonly now = () => new Date()) {}

  handle(event: SeeduplexEvent) {
    const round = this.current;
    switch (event.type) {
      case "user.started":
        if (round) this.finish(round, round.replying && !round.done);
        if (this.audible) this.output.send({ type: "interrupted" });
        this.audible = false;
        this.current = { itemId: event.itemId, startedAt: this.now(), userText: "", replyText: "", interrupted: false, replying: false, done: false };
        return;
      case "user.text":
        if (round?.itemId !== event.itemId || (round.replying && !event.final)) return;
        round.userText = event.text;
        this.output.send({ type: "user", text: event.text, final: event.final });
        return;
      case "user.failed":
        if (round?.itemId === event.itemId && !round.replying) this.current = null;
        return;
      case "reply.delta":
      case "reply.text":
        if (round?.itemId !== event.questionId || round.done) return;
        round.replying = true;
        round.replyText = event.type === "reply.delta" ? round.replyText + event.text : event.text;
        this.output.send({ type: "assistant", text: round.replyText, final: false });
        return;
      case "reply.audio":
        if (round?.itemId !== event.questionId || round.done) return;
        round.replying = true;
        this.audible = true;
        this.output.audio(event.audio);
        return;
      case "reply.done":
        if (round?.itemId !== event.questionId) return;
        this.finish(round, false);
        return;
    }
  }

  end() {
    const round = this.current;
    if (round) this.finish(round, round.replying && !round.done);
    return this.recording;
  }

  private finish(round: Round, interrupted: boolean) {
    if (round.done) return;
    round.done = true;
    if (this.current === round) this.current = null;
    if (round.replyText) this.output.send({ type: "assistant", text: round.replyText, final: true });
    const userText = round.userText.trim();
    if (!userText || !round.replyText.trim()) return;
    const finished: VoiceCallRound = { itemId: round.itemId, startedAt: round.startedAt, userText, replyText: round.replyText.trim(), interrupted };
    this.recording = this.recording.then(async () => {
      try {
        const { turnId } = await this.output.record(finished);
        this.recorded += 1;
        this.output.send({ type: "recorded", turnId });
      } catch (error) {
        this.output.onRecordError(error);
      }
    });
  }
}
