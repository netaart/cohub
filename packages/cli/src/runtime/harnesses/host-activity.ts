import { randomUUID } from "node:crypto";
import { record, type JsonRecord, type JsonRpcProcess } from "../json-rpc.js";
import { array, text } from "./process.js";

export type BackgroundTask = { id: string; toolCallId: string | null; kind: string; description: string };

export type CommandTask = {
  id: string;
  toolCallId: string;
  command: string;
  cwd: string;
  startedAt: number;
  launchedBy: string | null;
};
export type CommandEnd = { status: string; summary: string; outputFile: string | null } | null;
export type CommandListener = { started(task: CommandTask): void; ended(task: CommandTask, end: CommandEnd): void };

export type HostTuning = { model: string | null; effort: string | null; env: Record<string, string> };
const CONTROL_TIMEOUT_MS = 10_000;

export type ReplyHandler = { event(event: JsonRecord): void; answer?(request: JsonRecord, signal: AbortSignal): Promise<JsonRecord> };

const TERMINAL_TASK = new Set(["completed", "failed", "stopped", "killed"]);
const COMMAND_TASK = "local_bash";
const activities = new WeakMap<JsonRpcProcess, HostActivity>();

/** Claude Code brackets each prompt's output with `command_lifecycle` by its `uuid`; other output is a reply the process started itself. */
export class HostActivity {
  static of(host: JsonRpcProcess): HostActivity {
    const known = activities.get(host);
    if (known) return known;
    const activity = new HostActivity(host);
    activities.set(host, activity);
    return activity;
  }

  readonly tasks = new Map<string, BackgroundTask>();
  lifecycle = false;
  replying = false;
  settledAt = 0;
  closed = false;
  started = 0;
  spent = 0;
  reply: ReplyHandler | null = null;
  commands: CommandListener | null = null;
  tuning: HostTuning | null = null;
  private readonly controls = new Map<string, (response: JsonRecord | null) => void>();
  private prompt: { uuid: string | null; started: boolean; listener: (event: JsonRecord) => void } | null = null;
  private readonly watchers = new Set<() => void>();
  private readonly running = new Map<string, CommandTask>();
  private readonly finals = new Map<string, string>();
  private readonly calls = new Map<string, string>();
  private cwd = "";

  private constructor(readonly host: JsonRpcProcess) {
    host.onEvent((event) => this.receive(event));
    host.onFailure(() => {
      this.closed = true;
      this.tasks.clear();
      this.replying = false;
      for (const id of [...this.running.keys()]) this.end(id, null);
      for (const settle of [...this.controls.values()]) settle(null);
      for (const watcher of this.watchers) watcher();
    });
  }

  get holding(): boolean { return this.tasks.size > 0; }

  get busy(): boolean { return this.holding || this.replying; }

  attach(uuid: string | null, listener: (event: JsonRecord) => void): () => void {
    const prompt = { uuid, started: false, listener };
    this.prompt = prompt;
    return () => { if (this.prompt === prompt) this.prompt = null; };
  }

  watch(listener: () => void): () => void {
    this.watchers.add(listener);
    return () => this.watchers.delete(listener);
  }

  async stopTask(taskId: string): Promise<boolean> {
    return await this.control({ subtype: "stop_task", task_id: taskId }) !== null;
  }

  interrupt(): void {
    void this.control({ subtype: "interrupt" });
  }

  async tune(next: HostTuning): Promise<boolean> {
    const current = this.tuning;
    // An effort, once set, has no default to return to.
    if (!current || (current.effort && !next.effort)) return false;
    if (current.model !== next.model && !await this.control({ subtype: "set_model", model: next.model ?? "default" })) return false;
    this.tuning = { ...current, model: next.model };
    const settings = {
      ...(next.effort && current.effort !== next.effort ? { effortLevel: next.effort } : {}),
      ...(JSON.stringify(current.env) !== JSON.stringify(next.env) ? { env: next.env } : {}),
    };
    if (Object.keys(settings).length > 0 && !await this.control({ subtype: "apply_flag_settings", settings })) return false;
    this.tuning = next;
    return true;
  }

  private control(request: JsonRecord): Promise<JsonRecord | null> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(null), CONTROL_TIMEOUT_MS);
      const settle = (response: JsonRecord | null) => { clearTimeout(timer); this.controls.delete(id); resolve(response); };
      this.controls.set(id, settle);
      try { this.host.write({ type: "control_request", request_id: id, request }); } catch { settle(null); }
    });
  }

  private receive(event: JsonRecord): void {
    const answer = event.type === "control_response" ? record(event.response) : null;
    const settle = answer ? this.controls.get(text(answer.request_id)) : undefined;
    if (answer && settle) { settle(answer.subtype === "success" ? record(answer.response) : null); return; }
    const prompt = this.prompt;
    const answering = event.type !== "command_lifecycle" && prompt && (!this.lifecycle || prompt.started) ? prompt : null;
    this.command(event, answering ? answering.uuid : null);
    const changed = this.track(event);
    if (event.type === "command_lifecycle") {
      this.lifecycle = true;
      if (prompt && prompt.uuid === text(event.command_uuid)) {
        if (event.state === "started") prompt.started = true;
        prompt.listener(event);
      }
    } else if (answering) answering.listener(event);
    else this.replied(event);
    if (event.type === "result" && typeof event.total_cost_usd === "number") this.spent = event.total_cost_usd;
    if (changed) for (const watcher of this.watchers) watcher();
  }

  private replied(event: JsonRecord): void {
    if (event.type === "control_request") { this.answer(event); return; }
    const before = this.replying;
    if (event.type === "system" && event.subtype === "init") this.replying = true;
    this.reply?.event(event);
    if (event.type === "result") { this.replying = false; this.settledAt = Date.now(); }
    if (before !== this.replying) for (const watcher of this.watchers) watcher();
  }

  /** Every permission prompt must be answered, or the process waits forever. */
  private answer(event: JsonRecord): void {
    const request = record(event.request);
    const respond = (response: JsonRecord) => {
      try { this.host.write({ type: "control_response", response: { subtype: "success", request_id: event.request_id, response } }); } catch { /* Closed meanwhile. */ }
    };
    const deny = { behavior: "deny", message: "Approval requires an interactive local client" };
    if (request.subtype !== "can_use_tool" || !this.reply?.answer) { respond(deny); return; }
    const scope = new AbortController();
    const off = this.host.onFailure(() => scope.abort());
    void this.reply.answer(request, scope.signal).catch((): JsonRecord => ({ behavior: "deny", message: "Approval failed" })).then(respond).finally(off);
  }

  private command(event: JsonRecord, launchedBy: string | null): void {
    if (event.type === "system" && event.subtype === "init") this.cwd = text(event.cwd) || this.cwd;
    if (event.type === "result") this.calls.clear();
    if (event.type === "assistant") {
      for (const block of array(record(event.message).content).map(record)) {
        const command = text(record(block.input).command);
        if (block.type === "tool_use" && command) this.calls.set(text(block.id), command);
      }
      return;
    }
    if (event.type !== "system") return;
    const id = text(event.task_id), toolCallId = text(event.tool_use_id);
    if (event.subtype === "task_started" && event.is_backgrounded === true && event.task_type === COMMAND_TASK && id && this.calls.has(toolCallId)) {
      const task = { id, toolCallId, command: this.calls.get(toolCallId) ?? "", cwd: this.cwd, startedAt: Date.now(), launchedBy };
      this.running.set(id, task);
      this.commands?.started(task);
      return;
    }
    if (event.subtype === "task_notification") this.end(id, { status: text(event.status), summary: text(event.summary), outputFile: text(event.output_file) || null });
    const status = text(record(event.patch).status);
    if (event.subtype === "task_updated" && TERMINAL_TASK.has(status) && this.running.has(id)) this.finals.set(id, status);
  }

  private end(id: string, end: CommandEnd): void {
    const task = this.running.get(id);
    if (!task) return;
    const status = this.finals.get(id);
    this.running.delete(id);
    this.finals.delete(id);
    this.commands?.ended(task, end ?? (status ? { status, summary: "", outputFile: null } : null));
  }

  private track(event: JsonRecord): boolean {
    if (event.type !== "system") return false;
    const id = text(event.task_id);
    if (event.subtype === "task_started" && id && event.is_backgrounded === true) {
      this.started += 1;
      this.tasks.set(id, { id, toolCallId: text(event.tool_use_id) || null, kind: text(event.task_type), description: text(event.description) });
      return true;
    }
    if ((event.subtype === "task_notification" && TERMINAL_TASK.has(text(event.status))) || (event.subtype === "task_updated" && TERMINAL_TASK.has(text(record(event.patch).status)))) {
      return this.tasks.delete(id);
    }
    if (event.subtype !== "background_tasks_changed") return false;
    const listed = new Map(array(event.tasks).map(record).filter((task) => text(task.task_id)).map((task) => [text(task.task_id), task]));
    let changed = false;
    for (const known of [...this.tasks.keys()]) if (!listed.has(known)) changed = this.tasks.delete(known) || changed;
    for (const [taskId, task] of listed) {
      if (this.tasks.has(taskId)) continue;
      this.tasks.set(taskId, { id: taskId, toolCallId: null, kind: text(task.task_type), description: text(task.description) });
      changed = true;
    }
    return changed;
  }
}
