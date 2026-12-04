import type { LocalHarness } from "@neta-art/cohub";
import type { JsonRecord, JsonRpcProcess } from "../json-rpc.js";
import { confirmQuiescentProcessGroup } from "../process-group.js";
import type { HostActivity, HostTuning, ReplyHandler } from "./host-activity.js";
import type { StreamJsonIdentity } from "./stream-json.js";

const IDLE_MS = 2 * 60_000;
const MAX_WARM = 4;
const HOLD_MAX_MS = 6 * 60 * 60_000;

export type HostBinding = {
  harness: LocalHarness;
  nativeSessionId: string;
  activity: HostActivity;
  identity: StreamJsonIdentity;
  answer: ReplyHandler["answer"] | null;
};

export type HostObserver = { reply?(binding: HostBinding, event: JsonRecord): void; bound?(binding: HostBinding): void };

type Warm = { activity: HostActivity; launch: string; nativeSessionId: string; heldSince: number | null; heldFor: number; timer: ReturnType<typeof setTimeout> | null; release: () => void };

const key = (harness: LocalHarness, nativeSessionId: string) => `${harness}:${nativeSessionId}`;

/** At most one kept process per Session; a replacement waits until the previous one has stopped. */
export class WarmHosts {
  private readonly warm = new Map<string, Warm>();
  private readonly closing = new Map<string, { host: JsonRpcProcess; closed: Promise<void> }>();
  private readonly live = new Map<string, HostBinding>();

  constructor(private readonly observer: HostObserver = {}) {}

  bind(binding: HostBinding): void {
    const id = key(binding.harness, binding.nativeSessionId);
    const { activity } = binding;
    this.live.set(id, binding);
    activity.reply = { event: (event) => this.observer.reply?.(binding, event), ...(binding.answer ? { answer: binding.answer } : {}) };
    this.observer.bound?.(binding);
    const off = activity.watch(() => {
      if (!activity.closed) return;
      off();
      if (this.live.get(id)?.activity === activity) this.live.delete(id);
    });
  }

  get background(): number {
    let count = 0;
    for (const entry of this.warm.values()) count += entry.activity.tasks.size + (entry.activity.replying ? 1 : 0);
    return count;
  }

  activity(harness: LocalHarness, nativeSessionId: string): HostActivity | null {
    return this.live.get(key(harness, nativeSessionId))?.activity ?? null;
  }

  async take(sessionId: string, nativeSessionId: string, launch: string, tuning: HostTuning): Promise<JsonRpcProcess | null> {
    const entry = this.warm.get(sessionId);
    if (entry && !entry.activity.closed) {
      const reused = entry.nativeSessionId === nativeSessionId && entry.launch === launch && await entry.activity.tune(tuning);
      if (this.warm.get(sessionId) === entry && !entry.activity.closed) {
        if (reused) {
          this.forget(sessionId);
          return entry.activity.host;
        }
        if (entry.activity.busy) throw new Error("This Chat still has background work running in a process this Turn cannot reuse; stop the background work and try again");
      }
    }
    this.retire(sessionId);
    const closing = this.closing.get(sessionId);
    if (closing) {
      await closing.closed.catch(async (error: unknown) => {
        const group = closing.host.processGroupId;
        if (group == null || !await confirmQuiescentProcessGroup(group)) throw new Error(`The Session's previous process has not stopped (${error instanceof Error ? error.message : String(error)})`);
      });
      if (this.closing.get(sessionId) === closing) this.closing.delete(sessionId);
    }
    return null;
  }

  keep(sessionId: string, nativeSessionId: string, launch: string, activity: HostActivity): void {
    const entry: Warm = { activity, launch, nativeSessionId, heldSince: null, heldFor: 0, timer: null, release: () => undefined };
    const off = activity.watch(() => this.schedule(sessionId, entry));
    entry.release = () => { off(); if (entry.timer) clearTimeout(entry.timer); };
    this.warm.set(sessionId, entry);
    this.schedule(sessionId, entry);
  }

  async close() {
    for (const sessionId of [...this.warm.keys()]) this.retire(sessionId);
    await Promise.allSettled([...this.closing.values()].map((closing) => closing.closed));
  }

  private schedule(sessionId: string, entry: Warm): void {
    if (this.warm.get(sessionId) !== entry) return;
    const { activity } = entry;
    if (activity.closed || (activity.replying && !activity.lifecycle)) { this.retire(sessionId); return; }
    const busy = activity.busy;
    if (busy && entry.heldSince !== null && entry.heldFor === activity.started) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.heldSince = busy ? Date.now() : null;
    entry.heldFor = activity.started;
    entry.timer = setTimeout(() => { if (this.warm.get(sessionId) === entry) this.retire(sessionId); }, busy ? HOLD_MAX_MS : IDLE_MS);
    entry.timer.unref();
    const idle = [...this.warm.entries()].filter(([, warm]) => warm.heldSince === null);
    if (idle.length > MAX_WARM) this.retire((idle[0] as [string, Warm])[0]);
  }

  private forget(sessionId: string) {
    this.warm.get(sessionId)?.release();
    this.warm.delete(sessionId);
  }

  private retire(sessionId: string) {
    const host = this.warm.get(sessionId)?.activity.host;
    if (!host) return;
    this.forget(sessionId);
    const previous = this.closing.get(sessionId)?.closed ?? Promise.resolve();
    const closed = previous.then(() => host.close());
    const closing = { host, closed };
    this.closing.set(sessionId, closing);
    closed.then(() => { if (this.closing.get(sessionId) === closing) this.closing.delete(sessionId); }, () => undefined);
  }
}
