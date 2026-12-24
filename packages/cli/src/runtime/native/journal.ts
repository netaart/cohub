import { createReadStream } from "node:fs";
import { mkdir, open, truncate, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import type { RuntimeExecutionEvent } from "@neta-art/cohub";

export type DurableEvent = Extract<RuntimeExecutionEvent, { type: "message.commit" | "turn.end" }>;
export type JournalEntry = { ordinal: number; end: boolean; offset: number; bytes: number };

const NEWLINE = 10;
const withFile = async <T>(path: string, flags: "r" | "w" | "a", use: (file: FileHandle) => Promise<T>): Promise<T> => {
  const file = await open(path, flags, 0o600);
  try { return await use(file); } finally { await file.close(); }
};
const entryOf = (event: DurableEvent, offset: number, bytes: number): JournalEntry => ({ ordinal: event.message.ordinal, end: event.type === "turn.end", offset, bytes });

export class TurnJournal {
  private readonly entries: JournalEntry[] = [];
  private readonly waiting = new Set<() => void>();
  private size = 0;
  private sealed = false;
  private failure: unknown = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(private readonly path: string) {}

  /** Continues the journal at `path`, if any; a line cut off by a crash is dropped. */
  static async load(path: string): Promise<TurnJournal> {
    const journal = new TurnJournal(path);
    try {
      let fragments: Buffer[] = [];
      for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
        let start = 0;
        for (let end = chunk.indexOf(NEWLINE); end >= 0; end = chunk.indexOf(NEWLINE, start)) {
          fragments.push(chunk.subarray(start, end));
          const line = Buffer.concat(fragments);
          journal.entries.push(entryOf(JSON.parse(line.toString("utf8")) as DurableEvent, journal.size, line.length));
          journal.size += line.length + 1;
          fragments = [];
          start = end + 1;
        }
        if (start < chunk.length) fragments.push(chunk.subarray(start));
      }
      if (fragments.length) await truncate(path, journal.size);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    return journal;
  }

  get length() { return this.entries.length; }
  get complete() { return this.entries.at(-1)?.end === true; }

  append(event: DurableEvent): Promise<void> {
    const line = Buffer.from(`${JSON.stringify(event)}\n`);
    this.writes = this.writes.then(async () => {
      if (this.failure) return;
      try {
        if (this.sealed) throw new Error("The Turn's journal is closed");
        if (!this.size) await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
        await withFile(this.path, this.size ? "a" : "w", async (file) => {
          await file.writeFile(line);
          if (event.type === "turn.end") await file.sync();
        });
        this.entries.push(entryOf(event, this.size, line.length - 1));
        this.size += line.length;
      } catch (error) { this.failure = error; }
      this.notify();
    });
    return this.writes;
  }

  async flush(): Promise<void> {
    await this.writes;
    if (this.failure) throw this.failure;
  }

  async seal(): Promise<void> {
    await this.writes;
    this.sealed = true;
    this.notify();
  }

  async at(index: number, signal: AbortSignal): Promise<JournalEntry | null> {
    for (;;) {
      signal.throwIfAborted();
      const entry = this.entries[index];
      if (entry) return entry;
      if (this.failure) throw this.failure;
      if (this.sealed || this.complete) return null;
      await new Promise<void>((resolve) => {
        const wake = () => { this.waiting.delete(wake); signal.removeEventListener("abort", wake); resolve(); };
        this.waiting.add(wake);
        signal.addEventListener("abort", wake, { once: true });
      });
    }
  }

  async read({ offset, bytes }: JournalEntry): Promise<string> {
    const buffer = Buffer.allocUnsafe(bytes);
    await withFile(this.path, "r", async (file) => {
      for (let filled = 0; filled < bytes;) {
        const { bytesRead } = await file.read(buffer, filled, bytes - filled, offset + filled);
        if (!bytesRead) throw new Error("The saved Turn result is no longer readable");
        filled += bytesRead;
      }
    });
    return buffer.toString("utf8");
  }

  async *events(): AsyncGenerator<DurableEvent> {
    for (const entry of [...this.entries]) yield JSON.parse(await this.read(entry)) as DurableEvent;
  }

  private notify() { for (const wake of [...this.waiting]) wake(); }
}
