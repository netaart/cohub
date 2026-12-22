import type { VoiceCallServerMessage } from "@cohub/protocol";
import { ASK_AGENT } from "./agent-tools.js";
import type { SeeduplexEvent, SeeduplexToolCall } from "./seeduplex.js";

export type VoiceCallRound = {
  itemId: string;
  startedAt: Date;
  userText: string;
  replyText: string;
  interrupted: boolean;
};

const QUIET_MS = 2_500;

export type VoiceCallDelegation = { delegated: boolean; result: string };

type Round = VoiceCallRound & {
  replying: boolean;
  heard: boolean;
  quiet: boolean;
  done: boolean;
  spoken: boolean;
  delegation: Promise<VoiceCallDelegation> | null;
};

export type VoiceCallRoundsOutput = {
  send(message: VoiceCallServerMessage): void;
  audio(pcm: Buffer): void;
  record?(round: VoiceCallRound): Promise<{ turnId: string }>;
  onRecordError(error: unknown): void;
  delegate(input: { itemId: string; prompt: string }): Promise<VoiceCallDelegation>;
  callTool(call: SeeduplexToolCall): string | Promise<string>;
  returnToolResult(callId: string, text: string): void;
  speak(text: string): void;
};

const readTask = (args: string) => {
  try {
    const task = (JSON.parse(args) as { task?: unknown }).task;
    return typeof task === "string" ? task.trim() : "";
  } catch {
    return "";
  }
};

export class VoiceCallRounds {
  private current: Round | null = null;
  private lastHeard: Round | null = null;
  private audible = false;
  private recording: Promise<void> = Promise.resolve();
  private readonly speeches: string[] = [];
  private readonly spoken: string[] = [];
  private quiet: NodeJS.Timeout | undefined;
  private ended = false;
  recorded = 0;

  constructor(private readonly output: VoiceCallRoundsOutput, private readonly now = () => new Date()) {}

  handle(event: SeeduplexEvent) {
    if (this.ended) return;
    const round = this.current;
    switch (event.type) {
      case "user.started":
        this.spoken.length = 0;
        this.begin({ itemId: event.itemId, startedAt: this.now(), userText: "", replyText: "", interrupted: false, replying: false, heard: false, quiet: false, done: false, spoken: false, delegation: null });
        return;
      case "user.text":
        if (round?.itemId !== event.itemId || round.spoken || (round.replying && !event.final)) return;
        round.userText = event.text;
        this.output.send({ type: "user", text: event.text, final: event.final });
        if (event.final && !round.heard) {
          round.heard = true;
          this.lastHeard = round;
          this.waitQuiet(round);
        }
        return;
      case "user.failed":
        if (round?.itemId === event.itemId && !round.replying && !round.delegation) this.current = null;
        this.speakNext();
        return;
      case "reply.started": {
        const text = event.spoken ? this.spoken.shift() : undefined;
        if (!text) return;
        this.begin({ itemId: event.questionId, startedAt: this.now(), userText: "", replyText: text, interrupted: false, replying: true, heard: true, quiet: true, done: false, spoken: true, delegation: null });
        this.output.send({ type: "assistant", text, final: false });
        return;
      }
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
        this.speakNext();
        return;
      case "tool.call":
        for (const call of event.calls) {
          if (call.name === ASK_AGENT) this.delegate(call);
          else void Promise.resolve(this.output.callTool(call)).then((result) => this.output.returnToolResult(call.callId, result));
        }
        return;
    }
  }

  speak(text: string) {
    if (this.ended) return;
    this.speeches.push(text);
    this.speakNext();
  }

  end() {
    this.ended = true;
    clearTimeout(this.quiet);
    const round = this.current;
    if (round) this.finish(round, round.replying && !round.done);
    return this.recording;
  }

  private begin(round: Round) {
    const previous = this.current;
    if (previous) this.finish(previous, previous.replying && !previous.done);
    if (this.audible && !round.spoken) this.output.send({ type: "interrupted" });
    this.audible = false;
    this.current = round;
  }

  private waitQuiet(round: Round) {
    round.quiet = false;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      round.quiet = true;
      this.speakNext();
    }, QUIET_MS);
  }

  private speakNext() {
    const round = this.current;
    if ((round && (!round.quiet || round.replying)) || this.spoken.length) return;
    const text = this.speeches.shift();
    if (!text) return;
    this.spoken.push(text);
    this.output.speak(text);
  }

  private delegate(call: SeeduplexToolCall) {
    const round = this.lastHeard;
    if (!round) return this.output.returnToolResult(call.callId, "Nothing was handed off: no request was heard yet.");
    round.replying = true;
    round.delegation ??= this.enqueue(() => this.output.delegate({
      itemId: round.itemId,
      prompt: round.userText.trim() || readTask(call.arguments),
    }));
    void round.delegation
      .catch((error: unknown): VoiceCallDelegation => ({ delegated: false, result: error instanceof Error ? error.message : String(error) }))
      .then(({ result }) => {
        this.output.returnToolResult(call.callId, result);
        if (this.current === round && !round.replyText) {
          round.replying = false;
          this.waitQuiet(round);
        }
      });
  }

  private enqueue<T>(task: () => Promise<T>) {
    const run = this.recording.then(task);
    this.recording = run.then(() => undefined, () => undefined);
    return run;
  }

  private finish(round: Round, interrupted: boolean) {
    if (round.done) return;
    round.done = true;
    if (this.current === round) this.current = null;
    if (this.lastHeard === round && round.replyText.trim() && !round.delegation) this.lastHeard = null;
    if (round.replyText) this.output.send({ type: "assistant", text: round.replyText, final: true });
    const userText = round.userText.trim();
    const record = this.output.record;
    if (!record || round.spoken || !userText || !round.replyText.trim()) return;
    const finished: VoiceCallRound = { itemId: round.itemId, startedAt: round.startedAt, userText, replyText: round.replyText.trim(), interrupted };
    const delegation = round.delegation;
    void this.enqueue(async () => {
      if (delegation && (await delegation.catch(() => null))?.delegated) return;
      try {
        const { turnId } = await record(finished);
        this.recorded += 1;
        this.output.send({ type: "recorded", turnId });
      } catch (error) {
        this.output.onRecordError(error);
      }
    });
  }
}
