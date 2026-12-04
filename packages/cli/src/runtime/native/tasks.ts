import { open } from "node:fs/promises";
import { NATIVE_TASK_COMMAND_MAX, NATIVE_TASK_CWD_MAX, NATIVE_TASK_OUTPUT_MAX, type LocalHarness, type NativeRuntimeEvent, type NativeTask, type NativeTaskKey, type NativeTaskResult, type NativeTasksResult } from "@neta-art/cohub";
import type { CommandEnd, CommandTask, HostActivity } from "../harnesses/host-activity.js";

const COMMAND_LIMIT_MS = 6 * 60 * 60_000;
const RETRY_MS = 5_000;
const REFUSED_MS = 10 * 60_000;
const SLOW_RETRY_MS = 5 * 60_000;
const EXIT_CODE = /exit code (-?\d+)/;

type Send = (event: NativeRuntimeEvent) => Promise<unknown>;
type Entry = {
  key: NativeTaskKey;
  activity: HostActivity;
  report: NativeTask | null;
  sent: NativeTask | null;
  refusedSince: number | null;
  warned: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  timedOut: boolean;
  ready: Promise<void>;
};

const keyOf = (key: NativeTaskKey) => JSON.stringify([key.harness, key.nativeSessionId, key.taskId]);

async function outputTail(path: string | null): Promise<{ output: string; truncated: boolean }> {
  if (!path) return { output: "", truncated: false };
  try {
    const handle = await open(path, "r");
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, NATIVE_TASK_OUTPUT_MAX);
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
      // Cut mid-character at the start, a tail may begin with a replacement character.
      const output = buffer.subarray(0, bytesRead).toString("utf8").replace(/^�+/, "");
      return { output, truncated: size > length };
    } finally { await handle.close(); }
  } catch { return { output: "", truncated: false }; }
}

function ending(end: CommandEnd, timedOut: boolean): Pick<NonNullable<NativeTask["end"]>, "reason" | "exitCode" | "message"> {
  if (timedOut) return { reason: "timed_out", exitCode: null, message: "Command timed out after 6 hours." };
  if (!end) return { reason: "aborted", exitCode: null, message: "Command aborted: its process ended." };
  const code = EXIT_CODE.exec(end.summary)?.[1];
  const exitCode = code === undefined ? null : Number(code);
  if (end.status === "completed") return { reason: "exited", exitCode: exitCode ?? 0 };
  if (end.status === "failed") return { reason: "exited", exitCode };
  return { reason: "aborted", exitCode: null, message: "Command aborted." };
}

export class NativeTasks {
  private readonly entries = new Map<string, Entry>();
  private send: Send | null = null;
  private reconciled = false;
  private flushing = false;
  private again = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: {
    replyTurn(harness: LocalHarness, nativeSessionId: string): Promise<string | null>;
    onError(message: string, context: Record<string, unknown>): void;
  }) {}

  connect(send: Send | null): void {
    this.send = send;
    this.reconciled = false;
    for (const entry of this.entries.values()) entry.refusedSince = null;
    if (send) void this.flush();
  }

  follow(harness: LocalHarness, nativeSessionId: string, activity: HostActivity): void {
    activity.commands = {
      started: (task) => this.started({ harness, nativeSessionId, taskId: task.id }, activity, task),
      ended: (task, end) => this.ended({ harness, nativeSessionId, taskId: task.id }, end),
    };
  }

  stop(key: NativeTaskKey): boolean {
    const entry = this.entries.get(keyOf(key));
    if (entry && !entry.report?.end) {
      void entry.activity.stopTask(key.taskId).then((stopped) => { if (!stopped) this.options.onError("Background command did not accept the stop", { ...key }); });
      return true;
    }
    if (!entry) { this.reconciled = false; void this.flush(); }
    return false;
  }

  get unreported(): number {
    if (!this.send) return 0;
    let count = 0;
    for (const entry of this.entries.values()) if (entry.report?.end) count += 1;
    return count;
  }

  close(): void {
    if (this.retry) clearTimeout(this.retry);
    for (const entry of this.entries.values()) if (entry.timer) clearTimeout(entry.timer);
  }

  private started(key: NativeTaskKey, activity: HostActivity, task: CommandTask): void {
    const entry: Entry = { key, activity, report: null, sent: null, refusedSince: null, warned: false, timer: null, timedOut: false, ready: Promise.resolve() };
    entry.timer = setTimeout(() => { entry.timedOut = true; void activity.stopTask(task.id); }, COMMAND_LIMIT_MS);
    entry.timer.unref();
    this.entries.set(keyOf(key), entry);
    entry.ready = (async () => {
      const turnId = task.launchedBy ?? await this.options.replyTurn(key.harness, key.nativeSessionId);
      if (!turnId) {
        this.options.onError("Background command has no recorded Turn", { ...key });
        this.entries.delete(keyOf(key));
        return;
      }
      entry.report = { ...key, turnId, toolCallId: task.toolCallId, command: task.command.slice(0, NATIVE_TASK_COMMAND_MAX), cwd: task.cwd.slice(0, NATIVE_TASK_CWD_MAX), startedAt: new Date(task.startedAt).toISOString() };
      void this.flush();
    })();
  }

  private ended(key: NativeTaskKey, end: CommandEnd): void {
    const entry = this.entries.get(keyOf(key));
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    const finishedAt = new Date().toISOString();
    void Promise.all([entry.ready, outputTail(end?.outputFile ?? null)]).then(([, { output, truncated }]) => {
      if (!entry.report) return;
      entry.report = { ...entry.report, end: { ...ending(end, entry.timedOut), output, outputTruncated: truncated, finishedAt } };
      void this.flush();
    });
  }

  private async flush(): Promise<void> {
    if (this.flushing) { this.again = true; return; }
    this.flushing = true;
    let pending = false;
    let delay = SLOW_RETRY_MS;
    try {
      // Anything asked meanwhile (a new report, a reconnect, an unknown stop) runs another pass.
      do {
        this.again = false;
        pending = false;
        delay = SLOW_RETRY_MS;
        for (const [id, entry] of this.entries) {
          const report = entry.report;
          if (!report || report === entry.sent) continue;
          const send = this.send;
          if (!send) { pending = true; break; }
          const result = await send({ type: "task", input: report }).then((value) => value as NativeTaskResult, (error: unknown) => error instanceof Error ? error.message : String(error));
          if (typeof result === "string" || !result.recorded) {
            const reason = typeof result === "string" ? result : "Turn never recorded";
            entry.refusedSince ??= Date.now();
            if (report.end && Date.now() - entry.refusedSince > COMMAND_LIMIT_MS) {
              this.options.onError("Background command end given up", { ...entry.key, turnId: report.turnId, reason });
              this.entries.delete(id);
              continue;
            }
            pending = true;
            if (Date.now() - entry.refusedSince < REFUSED_MS) delay = RETRY_MS;
            else if (!entry.warned) {
              entry.warned = true;
              this.options.onError("Background command report keeps being refused", { ...entry.key, turnId: report.turnId, reason });
            }
            continue;
          }
          entry.refusedSince = null;
          entry.sent = report;
          if (report.end && entry.report === report) this.entries.delete(id);
        }
        const send = this.send;
        if (send && !this.reconciled) {
          this.reconciled = true;
          const running = [...this.entries.values()].map((entry) => entry.key);
          const result = await send({ type: "tasks", input: { running } }).then((value) => value as NativeTasksResult, () => null);
          if (!result) { this.reconciled = false; pending = true; delay = RETRY_MS; }
          for (const key of result?.stop ?? []) if (this.entries.has(keyOf(key))) this.stop(key);
        }
      } while (this.again);
    } finally { this.flushing = false; }
    if (pending && this.send) {
      if (this.retry) clearTimeout(this.retry);
      this.retry = setTimeout(() => { this.retry = null; void this.flush(); }, delay);
      this.retry.unref();
    }
  }
}
