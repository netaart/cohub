import { setTimeout as delay } from "node:timers/promises";
import { RUNTIME_MAX_FRAME_BYTES, type ContentBlock, type RuntimeExecutionEvent } from "@neta-art/cohub";
import type { TurnJournal } from "./native/journal.js";
import { SizeLimitError } from "./native/transcript.js";

const WINDOW_BYTES = 4 * 1024 * 1024;
const STREAM_BACKLOG_BYTES = 1024 * 1024;
const WINDOW_POLL_MS = 20;
const CATCH_UP_MS = 200;

export class LiveMessages {
  private readonly open = new Map<number, Map<number, ContentBlock>>();

  apply(event: RuntimeExecutionEvent): void {
    if (event.type === "message.commit") this.open.delete(event.message.ordinal);
    else if (event.type === "message.start") { if (!this.open.has(event.ordinal)) this.open.set(event.ordinal, new Map()); }
    else if (event.type === "content.replace") this.open.set(event.ordinal, new Map(event.content.entries()));
    else if (event.type === "text.delta") {
      const blocks = this.open.get(event.ordinal);
      const previous = blocks?.get(event.index);
      const text = previous?.type === "text" ? previous.text : previous?.type === "thinking" ? previous.thinking : "";
      blocks?.set(event.index, event.kind === "text" ? { type: "text", text: text + event.delta } : { type: "thinking", thinking: text + event.delta });
    }
  }

  *snapshot(): Generator<RuntimeExecutionEvent> {
    for (const [ordinal, blocks] of this.open) {
      yield { type: "message.start", ordinal };
      if (!blocks.size) continue;
      const content: ContentBlock[] = [];
      for (let block = blocks.get(0); block; block = blocks.get(content.length)) content.push(block);
      yield { type: "content.replace", ordinal, content };
      // A replacement numbers its blocks from 0; text streamed past a gap keeps the index its next delta names.
      for (const [index, block] of blocks) {
        if (index < content.length) continue;
        if (block.type === "text") yield { type: "text.delta", ordinal, index, kind: "text", delta: block.text };
        else if (block.type === "thinking") yield { type: "text.delta", ordinal, index, kind: "thinking", delta: block.thinking };
      }
    }
  }
}

type DeliveryOptions = {
  requestId: string;
  journal: TurnJournal;
  live?: LiveMessages;
  persisted?: number[];
  signal: AbortSignal;
  send: (data: string) => void;
  backlog: () => number;
};

export class TurnDelivery {
  private readonly stopped = new AbortController();
  private readonly signal: AbortSignal;
  private readonly persisted: Set<number>;
  private readonly unconfirmed = new Map<number, number>();
  private unconfirmedBytes = 0;
  private streaming = false;
  private catchUpTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: DeliveryOptions) {
    this.signal = AbortSignal.any([options.signal, this.stopped.signal]);
    this.persisted = new Set(options.persisted);
  }

  get active() { return !this.signal.aborted; }

  async run(): Promise<boolean> {
    const { journal } = this.options;
    try {
      for (let index = 0; ; index += 1) {
        if (index >= journal.length && !this.streaming && !this.catchUpTimer) this.catchUp();
        const entry = await journal.at(index, this.signal);
        if (!entry) return false;
        if (!entry.end && this.persisted.has(entry.ordinal)) continue;
        await this.room(entry.bytes);
        const event = await journal.read(entry);
        this.signal.throwIfAborted();
        if (!entry.end && this.options.persisted) {
          this.unconfirmed.set(entry.ordinal, entry.bytes);
          this.unconfirmedBytes += entry.bytes;
        }
        this.options.send(this.frame(event, entry.end));
        if (entry.end) return true;
      }
    } finally { this.stop(); }
  }

  stream(event: RuntimeExecutionEvent): void {
    if (!this.streaming || !this.active) return;
    if (this.options.backlog() > STREAM_BACKLOG_BYTES) {
      this.streaming = false;
      this.catchUpTimer = setTimeout(() => this.catchUp(), CATCH_UP_MS);
      return;
    }
    const data = this.wrap(JSON.stringify(event));
    if (Buffer.byteLength(data) > RUNTIME_MAX_FRAME_BYTES) return;
    try { this.options.send(data); } catch { /* The connection is closing, which ends this delivery. */ }
  }

  committed(ordinal: number): void {
    this.unconfirmedBytes -= this.unconfirmed.get(ordinal) ?? 0;
    this.unconfirmed.delete(ordinal);
  }

  stop(): void {
    clearTimeout(this.catchUpTimer);
    this.stopped.abort();
  }

  private catchUp(): void {
    this.catchUpTimer = undefined;
    const { live } = this.options;
    if (!this.active || !live) return;
    this.streaming = true;
    for (const event of live.snapshot()) this.stream(event);
  }

  private async room(bytes: number): Promise<void> {
    while (this.options.backlog() > WINDOW_BYTES || (this.unconfirmed.size && this.unconfirmedBytes + bytes > WINDOW_BYTES)) {
      await delay(WINDOW_POLL_MS, undefined, { signal: this.signal });
    }
  }

  private frame(event: string, end: boolean): string {
    const data = this.wrap(event);
    if (Buffer.byteLength(data) <= RUNTIME_MAX_FRAME_BYTES) return data;
    if (end) {
      const { requests, ...result } = JSON.parse(event) as { requests?: unknown };
      if (requests) return this.frame(JSON.stringify(result), false);
    }
    throw new SizeLimitError(`A message of this Turn exceeds the ${RUNTIME_MAX_FRAME_BYTES / 1024 / 1024} MiB transfer limit; the full result is kept on the local machine`);
  }

  private wrap(event: string) { return `{"type":"runtime.event","requestId":"${this.options.requestId}","event":${event}}`; }
}
