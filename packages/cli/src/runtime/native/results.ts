import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { RUNTIME_RECOVERY_BATCH_SIZE, type ContentBlock, type LocalHarness, type RuntimeMessage, type RuntimePendingExecution, type RuntimeTurnInput } from "@neta-art/cohub";
import { atomicRuntimeJson } from "../archive-store.js";
import { confirmQuiescentProcessGroup, ProcessCleanupUncertainError, processStart, stopProcessGroup } from "../process-group.js";
import { readTranscript } from "./adapters.js";
import { TurnJournal, type DurableEvent } from "./journal.js";
import type { NativeSession } from "./sessions.js";

export class ContextRequiredError extends Error {}

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

type Receipt = {
  version: 2;
  requestId: string | null;
  sessionId: string;
  turnId: string;
  session: NativeSession;
  events?: DurableEvent[];
  processGroup?: { id: number; start: string };
  uncertainCleanup?: { processGroupId: number; error: string; confirmedAt?: string };
  resolved?: true;
};

/** A Turn whose prompt was not sent yet; kept apart from receipts, which earlier Runtimes read. */
type Dispatched = { requestId: string | null; sessionId: string; turnId: string; harness: LocalHarness };

export type RecoveredResult = { session: NativeSession; journal: TurnJournal };
export const NOT_STARTED = "not_started";

const blockKey = (block: ContentBlock) => {
  if (block.type === "text") return `text:${block.text}`;
  if (block.type === "thinking") return `thinking:${block.thinking}`;
  if (block.type === "tool_use") return `tool_use:${block.id}`;
  if (block.type === "tool_result") return `tool_result:${block.tool_use_id}`;
  return JSON.stringify(block);
};

async function stopLeftover(receipt: Receipt) {
  const group = receipt.processGroup;
  if (group?.start && await processStart(group.id) === group.start) await stopProcessGroup(group.id);
}

export class ExecutionResults {
  private readonly journals = new Map<string, TurnJournal>();
  private readonly changes = new Map<string, Promise<void>>();

  constructor(private readonly root: string) {}

  private path(sessionId: string) { return join(this.root, "executions", `${sessionId}.json`); }
  private journalPath(turnId: string) { return join(this.root, "journals", `${turnId}.jsonl`); }
  private dispatchedPath(sessionId: string) { return join(this.root, "dispatched", `${sessionId}.json`); }

  private exclusive<T>(sessionId: string, change: () => Promise<T>): Promise<T> {
    const result = (this.changes.get(sessionId) ?? Promise.resolve()).then(change);
    const done = result.then(() => undefined, () => undefined).finally(() => { if (this.changes.get(sessionId) === done) this.changes.delete(sessionId); });
    this.changes.set(sessionId, done);
    return result;
  }

  private async dispatched(sessionId: string): Promise<Dispatched | null> {
    try {
      const value = JSON.parse(await readFile(this.dispatchedPath(sessionId), "utf8")) as Dispatched;
      return value.sessionId === sessionId ? value : null;
    } catch (error) { if (missing(error)) return null; throw error; }
  }

  private async read(sessionId: string): Promise<Receipt | null> {
    try {
      const receipt = JSON.parse(await readFile(this.path(sessionId), "utf8")) as Receipt;
      if (receipt.version !== 2 || receipt.sessionId !== sessionId) throw new Error("Invalid execution receipt");
      return receipt;
    } catch (error) { if (missing(error)) return null; throw error; }
  }

  /**
   * Admit a new Turn. An unacknowledged earlier Turn is released once the server has settled it;
   * otherwise the server must decide first, so a result is never overwritten unseen.
   */
  admit(input: RuntimeTurnInput): Promise<string | null> {
    return this.exclusive(input.sessionId, async () => {
      const receipt = await this.read(input.sessionId);
      if (!receipt || receipt.turnId === input.turnId) return null;
      const { resolvedTurnIds, settledTurnIds, complete } = input.context;
      const resolved = receipt.resolved === true || resolvedTurnIds?.includes(receipt.turnId) === true;
      if (resolved || settledTurnIds?.includes(receipt.turnId)) {
        if (resolved) await stopLeftover(receipt).catch((error: unknown) => { throw error instanceof ProcessCleanupUncertainError ? new Error(error.message) : error; });
        await this.release(receipt);
        return resolved ? receipt.session.path : null;
      }
      if (complete === false) throw new ContextRequiredError("Server resolution is required for the pending native execution");
      throw new Error(`Local turn ${receipt.turnId} has unconfirmed results; reconcile it before continuing`);
    });
  }

  dispatch(input: Pick<RuntimeTurnInput, "sessionId" | "turnId" | "harness">, requestId: string | null): Promise<void> {
    return this.exclusive(input.sessionId, async () => {
      await atomicRuntimeJson(this.dispatchedPath(input.sessionId), { requestId, sessionId: input.sessionId, turnId: input.turnId, harness: input.harness } satisfies Dispatched);
    });
  }

  undispatch(input: Pick<RuntimeTurnInput, "sessionId" | "turnId">): Promise<void> {
    return this.exclusive(input.sessionId, () => this.clearDispatched(input));
  }

  private async clearDispatched(input: Pick<RuntimeTurnInput, "sessionId" | "turnId">): Promise<void> {
    if ((await this.dispatched(input.sessionId))?.turnId !== input.turnId) return;
    this.journals.delete(input.turnId);
    await rm(this.dispatchedPath(input.sessionId), { force: true });
  }

  start(session: NativeSession, input: Pick<RuntimeTurnInput, "sessionId" | "turnId">, requestId: string | null, processGroup: number | null = null): Promise<void> {
    return this.exclusive(input.sessionId, async () => {
      const start = processGroup != null && process.platform !== "win32" ? await processStart(processGroup) : null;
      const group = processGroup != null && start ? { processGroup: { id: processGroup, start } } : {};
      await atomicRuntimeJson(this.path(input.sessionId), { version: 2, requestId, sessionId: input.sessionId, turnId: input.turnId, session, ...group } satisfies Receipt);
      await rm(this.dispatchedPath(input.sessionId), { force: true });
    });
  }

  journal(turnId: string): TurnJournal {
    const journal = new TurnJournal(this.journalPath(turnId));
    this.journals.set(turnId, journal);
    return journal;
  }

  /** Saves how a Turn ended. The receipt comes first: a result is never found without its caveats. */
  record(session: NativeSession, input: Pick<RuntimeTurnInput, "sessionId" | "turnId">, requestId: string | null, events: DurableEvent[], uncertainCleanup?: Receipt["uncertainCleanup"]): Promise<void> {
    return this.exclusive(input.sessionId, async () => {
      await atomicRuntimeJson(this.path(input.sessionId), { version: 2, requestId, sessionId: input.sessionId, turnId: input.turnId, session, ...(uncertainCleanup ? { uncertainCleanup } : {}) } satisfies Receipt);
      await this.append(this.journals.get(input.turnId) ?? this.journal(input.turnId), events);
    });
  }

  recover(input: Pick<RuntimeTurnInput, "sessionId" | "turnId" | "harness">, requestId?: string): Promise<RecoveredResult | typeof NOT_STARTED | null> {
    return this.exclusive(input.sessionId, async () => {
      const receipt = await this.read(input.sessionId);
      if (!receipt || receipt.turnId !== input.turnId) {
        const dispatched = await this.dispatched(input.sessionId);
        if (dispatched?.turnId !== input.turnId || dispatched.harness !== input.harness) return null;
        if (requestId && dispatched.requestId != null && dispatched.requestId !== requestId) throw new Error("Runtime result execution identity mismatch");
        return NOT_STARTED;
      }
      if (receipt.session.harness !== input.harness || receipt.resolved) return null;
      if (requestId && receipt.requestId != null && receipt.requestId !== requestId) throw new Error("Runtime result execution identity mismatch");
      // A quiescent process group upgrades the receipt to confirmed; a live one stays uncertain.
      if (receipt.uncertainCleanup && !receipt.uncertainCleanup.confirmedAt) {
        if (!await confirmQuiescentProcessGroup(receipt.uncertainCleanup.processGroupId)) return null;
        receipt.uncertainCleanup.confirmedAt = new Date().toISOString();
        await atomicRuntimeJson(this.path(input.sessionId), receipt);
      }
      const journal = await this.saved(receipt);
      return journal.length ? { session: receipt.session, journal } : null;
    });
  }

  acknowledge(sessionId: string, turnId: string): Promise<void> {
    return this.exclusive(sessionId, async () => {
      const receipt = await this.read(sessionId);
      if (!receipt) return;
      if (receipt.turnId !== turnId) throw new Error("Runtime acknowledgement identity mismatch");
      await this.release(receipt);
    });
  }

  settle(sessionId: string, turnId: string, resolved: boolean): Promise<void> {
    return this.exclusive(sessionId, async () => {
      await this.clearDispatched({ sessionId, turnId });
      const receipt = await this.read(sessionId);
      if (receipt?.turnId !== turnId || receipt.resolved) return;
      if (!resolved) { await this.release(receipt); return; }
      await stopLeftover(receipt);
      await atomicRuntimeJson(this.path(sessionId), { ...receipt, resolved: true } satisfies Receipt);
    });
  }

  private async append(journal: TurnJournal, events: DurableEvent[]): Promise<void> {
    for (const event of events) void journal.append(event);
    await journal.flush();
  }

  private async release({ sessionId, turnId }: Receipt): Promise<void> {
    await rm(this.path(sessionId), { force: true });
    await this.journals.get(turnId)?.seal();
    this.journals.delete(turnId);
    await rm(this.journalPath(turnId), { force: true });
  }

  private async saved(receipt: Receipt): Promise<TurnJournal> {
    const { events: earlier, ...header } = receipt;
    const open = this.journals.get(receipt.turnId);
    if (open?.complete) return open;
    const journal = await TurnJournal.load(this.journalPath(receipt.turnId));
    this.journals.set(receipt.turnId, journal);
    if (journal.complete) return journal;
    const missing = earlier?.slice(journal.length) ?? await this.fromTranscript(receipt.session, receipt.turnId, journal);
    if (missing) await this.append(journal, missing);
    else await journal.seal();
    if (earlier) await atomicRuntimeJson(this.path(receipt.sessionId), header satisfies Receipt);
    return journal;
  }

  async pendingTurnIds(sessionId: string): Promise<string[]> {
    const receipt = await this.read(sessionId);
    return receipt ? [receipt.turnId] : [];
  }

  async unconfirmed(): Promise<boolean> {
    for (const name of await this.names("executions")) {
      const receipt = await this.read(name).catch(() => null);
      if (receipt && !receipt.resolved) return true;
    }
    return false;
  }

  async *pendingBatches(): AsyncGenerator<RuntimePendingExecution[]> {
    const pending: RuntimePendingExecution[] = [];
    for (const name of await this.names("executions")) {
      const receipt = await this.read(name).catch(() => null);
      if (receipt && !receipt.resolved) pending.push({ sessionId: receipt.sessionId, turnId: receipt.turnId, harness: receipt.session.harness });
    }
    const started = new Set(pending.map((execution) => execution.sessionId));
    for (const name of await this.names("dispatched")) {
      const dispatched = started.has(name) ? null : await this.dispatched(name).catch(() => null);
      if (dispatched) pending.push({ sessionId: dispatched.sessionId, turnId: dispatched.turnId, harness: dispatched.harness });
    }
    for (let index = 0; index < pending.length; index += RUNTIME_RECOVERY_BATCH_SIZE) yield pending.slice(index, index + RUNTIME_RECOVERY_BATCH_SIZE);
  }

  private async names(directory: string) {
    const names = await readdir(join(this.root, directory)).catch((error) => { if (missing(error)) return []; throw error; });
    return names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
  }

  private async fromTranscript(session: NativeSession, turnId: string, journal: TurnJournal): Promise<DurableEvent[] | null> {
    const transcript = await readTranscript(session.path, session.harness).catch(() => null);
    const turn = transcript?.turns.find((entry) => entry.cloudTurnId === turnId);
    const result = turn?.result;
    if (!result || result.status === "interrupted" || turn !== transcript?.turns.at(-1)) return null;
    const messages = result.messages.filter((message) => message.content.length);
    if (!messages.length) return null;
    // The server may hold what the journal does, so its messages keep their ordinals and only the rest is added.
    const recorded = new Map<string, number>();
    let next = 0;
    for await (const { message } of journal.events()) {
      next = Math.max(next, message.ordinal + 1);
      for (const block of message.content) recorded.set(blockKey(block), (recorded.get(blockKey(block)) ?? 0) + 1);
    }
    const unrecorded = (block: ContentBlock) => {
      const count = recorded.get(blockKey(block)) ?? 0;
      if (count) recorded.set(blockKey(block), count - 1);
      return !count;
    };
    const rest = messages.map((entry) => ({ ...entry, content: entry.content.filter(unrecorded) }));
    const final = [rest.pop(), messages.at(-1)].find((entry) => entry?.content.length) as (typeof messages)[number];
    const commits = rest.filter((entry) => entry.content.length);
    const message = (entry: (typeof messages)[number], ordinal: number): RuntimeMessage => ({
      ordinal,
      content: entry.content,
      provider: entry.provider ?? null,
      model: entry.model ?? null,
      usage: (entry.usage ?? null) as RuntimeMessage["usage"],
      stopReason: entry.stopReason ?? "stop",
      errorMessage: entry.errorMessage ?? null,
    });
    return [
      ...commits.map((entry, index) => ({ type: "message.commit", message: message(entry, next + index) }) as const),
      { type: "turn.end", message: message(final, next + commits.length), resume: "native", archive: null, ...(result.requests?.length ? { requests: result.requests } : {}) },
    ];
  }
}
