import type { Ask, AskAnswer, AskCancelReason, CreateAskInput, NativeRuntimeEvent, RuntimeAskSettled } from "@neta-art/cohub";

type Send = (event: NativeRuntimeEvent) => Promise<unknown>;
export type AskOutcome =
  | { status: "answered"; answers: Record<string, AskAnswer> }
  | { status: "cancelled"; cancelReason: AskCancelReason }
  | { status: "expired" };

type Call = { sessionId: string; turnId: string; toolCallId: string; ask: CreateAskInput };
type Settled = Pick<Ask, "status" | "cancelReason" | "answers">;
type Waiting = Call & { resolve: (outcome: AskOutcome) => void };

/** A push can beat the reply that opened the Ask, so it is kept briefly. */
const EARLY_MS = 60_000;
const RECHECK_MS = 60_000;
/** Past its deadline, an Ask whose outcome cannot be read stops the wait with an error, not a guess. */
const CONFIRM_GRACE_MS = 5 * 60_000;

const outcomeOf = (ask: Settled): AskOutcome | null => {
  if (ask.status === "answered" && ask.answers) return { status: "answered", answers: ask.answers };
  if (ask.status === "cancelled") return { status: "cancelled", cancelReason: ask.cancelReason ?? "dismissed" };
  if (ask.status === "expired") return { status: "expired" };
  return null;
};

/**
 * Asks the person who sent a Turn over the control connection while its Harness waits in place.
 * The Ask is durable: asking again for the same call returns it, so a lost connection or push only
 * delays the answer. Answers are pushed; a slow re-check and every reconnect catch a lost push.
 */
export class AskBroker {
  private send: Send | null = null;
  private readonly waiting = new Map<string, Waiting>();
  private readonly early = new Map<string, Settled>();
  private readonly reconnected = new Set<() => void>();

  constructor(private readonly recheckMs = RECHECK_MS, private readonly graceMs = CONFIRM_GRACE_MS) {}

  /** `null` while the Gateway cannot relay answers; open Asks keep waiting. */
  connect(send: Send | null): void {
    this.send = send;
    if (!send) return;
    for (const wake of this.reconnected) wake();
    for (const id of this.waiting.keys()) this.recheck(id);
  }

  get available(): boolean { return this.send !== null; }

  /** Rejects when the server will not ask, with a reason the model can act on. */
  async ask(call: Call, signal: AbortSignal): Promise<AskOutcome> {
    signal.throwIfAborted();
    if (!this.send) throw new Error("Asking requires a connected Cohub Runtime");
    const ask = await this.open(call, signal);
    const settled = outcomeOf(this.early.get(ask.id) ?? ask);
    if (settled) return settled;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let onAbort = () => {};
    try {
      return await new Promise<AskOutcome>((resolve, reject) => {
        this.waiting.set(ask.id, { ...call, resolve });
        // Only the server says it expired; an answer given before its deadline still counts.
        if (ask.expiresAt) {
          const deadline = Math.max(0, Date.parse(ask.expiresAt) - Date.now());
          timer = setTimeout(() => this.recheck(ask.id), deadline);
          giveUp = setTimeout(() => reject(new Error(`Could not read the answer to ask ${ask.id}; read it with \`cohub ask get ${ask.id}\``)), deadline + this.graceMs);
        }
        poll = setInterval(() => this.recheck(ask.id), this.recheckMs);
        // The server closes the Ask with its Turn, as a steer or a stop.
        onAbort = () => resolve({ status: "cancelled", cancelReason: "stopped" });
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
    } finally {
      clearTimeout(timer);
      clearTimeout(giveUp);
      clearInterval(poll);
      signal.removeEventListener("abort", onAbort);
      this.waiting.delete(ask.id);
    }
  }

  settle(event: Pick<RuntimeAskSettled, "askId" | "sessionId" | "turnId" | "status" | "cancelReason" | "answers">): void {
    const call = this.waiting.get(event.askId);
    if (!call) {
      this.early.set(event.askId, event);
      setTimeout(() => this.early.delete(event.askId), EARLY_MS).unref();
    } else if (call.sessionId === event.sessionId && call.turnId === event.turnId) this.finish(event.askId, event);
  }

  private finish(id: string, ask: Settled) {
    const outcome = outcomeOf(ask);
    if (outcome) this.waiting.get(id)?.resolve(outcome);
  }

  private recheck(id: string) {
    const call = this.waiting.get(id);
    if (call && this.send) void request(this.send, call).then((ask) => this.finish(id, ask), () => undefined);
  }

  /** A connection lost mid-request asks again once back; a refusal on a live connection is final. */
  private async open(call: Call, signal: AbortSignal): Promise<Ask> {
    for (;;) {
      signal.throwIfAborted();
      const send = this.send;
      try {
        if (send) return await request(send, call);
      } catch (error) {
        if (this.send === send) throw error;
      }
      if (!this.send) await new Promise<void>((resolve, reject) => {
        const wake = () => { this.reconnected.delete(wake); signal.removeEventListener("abort", stop); resolve(); };
        const stop = () => { this.reconnected.delete(wake); signal.removeEventListener("abort", stop); reject(signal.reason); };
        this.reconnected.add(wake);
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
      });
    }
  }
}

async function request(send: Send, call: Call): Promise<Ask> {
  const result = await send({ type: "ask", ...call }) as { ask?: Ask } | null;
  if (!result?.ask) throw new Error("Cohub did not open the question");
  return result.ask;
}
