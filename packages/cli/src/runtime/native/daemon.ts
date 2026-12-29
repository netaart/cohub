import { join } from "node:path";
import { servedSpaces, servedSpacesPath } from "../../machine/harnesses.js";
import type { NativeRuntimeEvent, NativeTurnProgress, RuntimeExecutionEvent } from "@neta-art/cohub";
import type { RuntimeArchiveStore } from "../archive-store.js";
import { serializeDiagnosticError, type RuntimeDiagnostics } from "../diagnostics.js";
import type { HarnessExecutables } from "../harnesses/types.js";
import { record } from "../json-rpc.js";
import type { SessionTurnProjectionClient } from "../turn-projection.js";
import { readTranscript, type Harness } from "./adapters.js";
import { ApprovalBroker } from "./approvals.js";
import { AskBroker } from "./asks.js";
import { CodexShared, type CodexChannel, type CodexEvent } from "./codex-link.js";
import { readNativeConfig, type NativeConfig } from "./config.js";
import type { Executor } from "./execution.js";
import { DEFAULT_IMPORT_CONCURRENCY, NativeIngest, type ImportFilter, type ImportJob, type TranscriptState } from "./ingest.js";
import { piExtensionSource, piExtensionState, type PiExtensionState } from "./install.js";
import { controlSocketPath, PROVIDER_RESPONSE } from "./pi-extension.js";
import { PI_MIN_VERSION, PiLink, type PiSessionLink } from "./pi-link.js";
import { atLeast, formatVersion, harnessVersion } from "./version.js";
import { ExecutionResults } from "./results.js";
import { NativeSessions } from "./sessions.js";
import { codexTranslator, LiveProgress, piTranslator, type Translator } from "./translate.js";
import { nativeWebSocketTransport } from "./transport.js";
import { readRuntimeSpaceBindings, watchRuntimeSpaceBindings } from "../space-binding.js";
import { WarmHosts, type HostBinding } from "../harnesses/warm-hosts.js";
import type { HostActivity } from "../harnesses/host-activity.js";
import { recordedTurn, streamJsonTranslator } from "../harnesses/stream-json.js";
import { HarnessLimits } from "../limits.js";
import { anthropicHeaderLimits, codexHeaderLimits } from "../provider-limits.js";
import { NativeTasks } from "./tasks.js";

const text = (value: unknown) => typeof value === "string" ? value : "";
/** Streamed previews reach the web at most this often. */
const STREAM_INTERVAL_MS = 250;
/** A client Cohub cannot stream is previewed from its file, at most this often. */
const FILE_PREVIEW_INTERVAL_MS = 2_000;
/** A file preview waits at least this many times as long as its last read took. */
const FILE_PREVIEW_COST_FACTOR = 20;
/** A rewrite of the bindings file settles before the scope is read again. */
const SCOPE_DEBOUNCE_MS = 100;
const REPLY_TURN_WAIT_MS = 60_000;

export type NativeStatus = {
  synced: Harness[];
  transcripts: number;
  running: number;
  background: number;
  pi: { extension: PiExtensionState; connected: number; unavailable: string | null } | null;
  codex: { control: "shared" | "private"; watching: number } | null;
  import: ImportJob & { queued: number; running: number };
};

type Stream = { translator: Translator; progress: LiveProgress };

/**
 * Everything the Runtime does with native sessions: the ingest engine (data plane), the Pi and
 * Codex links (control plane), and the executor that runs Cohub Turns through them.
 */
export class NativeRuntime {
  readonly ingest: NativeIngest;
  readonly executor: Executor;
  private readonly pi: PiLink;
  private readonly codex: CodexShared;
  private readonly streams = new Map<string, Stream>();
  private readonly filePreviews = new Map<string, { progress: LiveProgress; timer: ReturnType<typeof setTimeout> | null; readMs: number }>();
  private readonly watched = new Map<string, { path: string | null }>();
  private readonly active = new Set<string>();
  private send: ((event: NativeRuntimeEvent) => Promise<unknown>) | null = null;
  private readonly approvals = new ApprovalBroker();
  private readonly asks = new AskBroker();
  private readonly lifetime = new AbortController();
  readonly tasks: NativeTasks;
  private extension: PiExtensionState = "missing";
  private scope: Promise<void> = Promise.resolve();
  private scopeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: {
    spaceId: string;
    root: string;
    stateRoot: string;
    harnesses: Harness[];
    executables: HarnessExecutables;
    identity: string;
    machine?: boolean;
    config: NativeConfig | null;
    archives: RuntimeArchiveStore;
    projectionSource: SessionTurnProjectionClient;
    diagnostics: RuntimeDiagnostics;
  }) {
    this.pi = new PiLink({
      socketPath: controlSocketPath(options.root), owns: (cwd) => this.ingest.owns(cwd),
      onEvent: (link, event) => this.onPiEvent(link, event),
      onConnect: (link) => this.ingest.controlChanged("pi", link.sessionId),
      onDisconnect: (link) => {
        this.endStream(`pi:${link.sessionId}`);
        this.ingest.controlChanged("pi", link.sessionId);
        if (link.sessionFile) this.ingest.touch(link.sessionFile);
      },
      onDroppedLine: (nativeSessionId, bytes) => options.diagnostics.log("warn", "native.pi_line_dropped", { nativeSessionId, bytes }, { component: "native", harness: "pi" }),
    });
    this.codex = new CodexShared(options.executables.codex || "codex", options.root, Boolean(options.config?.codexShared) && options.harnesses.includes("codex"));
    this.codex.onConnect((channel) => this.observeCodex(channel));
    // Its next Turn is found again through the server's status broadcast.
    this.codex.onRelease((threadId) => {
      this.watched.delete(threadId);
      this.endStream(`codex:${threadId}`);
    });
    this.ingest = new NativeIngest({
      spaceId: options.spaceId,
      cwd: options.root,
      harnesses: this.synced,
      autoImport: options.machine,
      enabledAt: options.config?.enabledAt ?? new Date().toISOString(),
      root: options.stateRoot,
      archives: options.archives,
      hooks: {
        settled: (state, mtimeMs) => {
          const host = this.host(state);
          if (host) return host.replying ? false : host.settledAt >= mtimeMs ? true : null;
          const link = state.harness === "pi" ? this.pi.find(state.nativeSessionId) : null;
          if (!link) return null;
          if (!link.idle) return false;
          // Idle and nothing written since it settled: done. A newer write lets the file decide.
          return link.settledAt >= mtimeMs ? true : null;
        },
        // Only Pi (extension) and Codex (shared app-server) have a control plane; other synced clients are read-only.
        controllable: (state) => this.host(state) !== null || (state.harness === "pi"
          ? this.pi.find(state.nativeSessionId) !== null
          : state.harness === "codex" && this.codex.enabled && (this.active.has(state.nativeSessionId) || this.watched.has(state.nativeSessionId) || this.codex.driving.has(state.nativeSessionId))),
        abortTurn: (state) => {
          const host = this.host(state);
          if (host) { host.interrupt(); return; }
          const stop = state.harness === "pi"
            ? this.pi.abort(state.nativeSessionId)
            : state.harness === "codex" && state.runningTurnKey ? this.codex.interrupt(state.nativeSessionId, state.runningTurnKey) : Promise.resolve(false);
          void stop.catch((error: unknown) => options.diagnostics.log("warn", "native.stop_failed", { error: serializeDiagnosticError(error) }, { harness: state.harness, sessionId: state.sessionId ?? undefined }));
        },
        onGrowth: (state) => this.onGrowth(state),
        onRunning: (state, turnId) => this.onRunning(state, turnId),
        onError: (error, context) => options.diagnostics.log("warn", "native.sync_pending", { path: context.path, error: serializeDiagnosticError(error) }, { component: "native", harness: context.harness }),
      },
    });
    this.tasks = new NativeTasks({
      replyTurn: (harness, nativeSessionId) => recordedTurn(this.ingest, harness, nativeSessionId, this.lifetime.signal, REPLY_TURN_WAIT_MS),
      onError: (message, context) => options.diagnostics.log("warn", "native.task_error", { message, ...context }, { component: "native" }),
    });
    const results = new ExecutionResults(options.stateRoot);
    this.executor = {
      cwd: options.root,
      executables: options.executables,
      sessions: new NativeSessions({
        root: options.stateRoot, spaceId: options.spaceId, projectionSource: options.projectionSource, archives: options.archives, ingest: this.ingest,
        onRestoreFailed: (error, context) => options.diagnostics.log("warn", "native.restore_failed", { error: serializeDiagnosticError(error), unrestorable: context.unrestorable }, { component: "archive", harness: context.harness, sessionId: context.sessionId }),
        onUnreachable: ({ sessionId, harness, path }) => options.diagnostics.log("warn", "native.session_unreachable", { path }, { component: "native", harness, sessionId }),
        onProjectionLoss: ({ sessionId, harness, ...loss }) => options.diagnostics.log("info", "native.projection_loss", loss, { component: "native", harness, sessionId }),
      }),
      results,
      ingest: this.ingest,
      archives: options.archives,
      pi: this.pi,
      codex: this.codex,
      approvals: this.approvals,
      asks: this.asks,
      warm: new WarmHosts({
        reply: (binding, event) => this.onHostReply(binding, event),
        bound: (binding) => this.tasks.follow(binding.harness, binding.nativeSessionId, binding.activity),
      }),
      piExtension: piExtensionSource(),
      limits: new HarnessLimits(join(options.stateRoot, "limits.json")),
      diagnostics: options.diagnostics,
    };
  }

  private get synced(): Harness[] {
    const { config, root, harnesses } = this.options;
    if (this.options.machine) return harnesses;
    return config?.root === root ? config.harnesses.filter((harness) => harnesses.includes(harness)) : [];
  }

  async start(signal: AbortSignal): Promise<void> {
    const degraded = (event: string) => (error: unknown) => this.options.diagnostics.log("warn", event, { error: serializeDiagnosticError(error) }, { component: "native" });
    await this.ingest.load().catch(degraded("native.ledger_unreadable"));
    await this.executor.limits.load();
    const path = this.options.machine ? servedSpacesPath() : undefined;
    await watchRuntimeSpaceBindings(() => this.scheduleScopeRefresh(), path).then((watcher) => {
      watcher.on("error", degraded("native.bindings_watch_failed"));
      signal.addEventListener("abort", () => watcher.close(), { once: true });
    }, (error) => {
      if (this.options.machine) throw error;
      degraded("native.bindings_watch_unavailable")(error);
    });
    await this.refreshScope(true);
    if (this.options.harnesses.includes("pi")) {
      const version = await harnessVersion(this.options.executables.pi || "pi");
      if (!atLeast(version, PI_MIN_VERSION)) this.pi.unavailable = `Pi ${formatVersion(version)} is older than Cohub supports for live control (${PI_MIN_VERSION.join(".")}+); upgrade Pi, then restart the Runtime`;
      else await this.pi.listen(signal).catch((error: unknown) => {
        this.pi.unavailable = `Pi control socket unavailable (${serializeDiagnosticError(error).message}); restart the Runtime`;
        degraded("native.pi_socket_unavailable")(error);
      });
      this.extension = await piExtensionState().catch(() => "missing" as const);
    }
    await this.ingest.watch(signal).catch(degraded("native.watch_unavailable"));
    // Connecting early lets a terminal Codex find the server before the first Cohub Turn needs it.
    if (this.codex.enabled) void this.codex.get();
  }

  /** `approvals` / `asks`: the Gateway relays decisions and answers back. `nativeMessages`: a large Turn is sent in several frames. */
  connect(send: ((event: NativeRuntimeEvent) => Promise<unknown>) | null, features: { approvals?: boolean; approvalScopes?: boolean; asks?: boolean; nativeMessages?: boolean; nativeTriggers?: boolean; nativeTasks?: boolean; nativeRequests?: boolean } = {}): void {
    this.send = send;
    this.ingest.connect(send ? nativeWebSocketTransport(send, { messages: features.nativeMessages, triggers: features.nativeTriggers, requests: features.nativeRequests }) : null);
    this.approvals.connect(send && features.approvals ? send : null, features.approvalScopes);
    this.asks.connect(send && features.asks ? send : null);
    this.tasks.connect(send && features.nativeTasks ? send : null);
  }

  stop(sessionId: string, turnId: string): boolean {
    return this.ingest.stop(sessionId, turnId);
  }

  status(): NativeStatus {
    const ingest = this.ingest.status();
    return {
      synced: this.synced,
      transcripts: ingest.transcripts,
      running: ingest.running,
      background: this.executor.warm.background + this.tasks.unreported,
      pi: this.options.harnesses.includes("pi") ? { extension: this.extension, connected: this.pi.list().length, unavailable: this.pi.unavailable } : null,
      codex: this.options.harnesses.includes("codex") ? { control: this.codex.enabled ? "shared" : "private", watching: this.watched.size } : null,
      import: ingest.import,
    };
  }

  async control(action: string, message: Record<string, unknown>): Promise<unknown> {
    if (action === "reload") return this.options.machine ? this.status() : await this.reload();
    if (action !== "import") throw new Error("Unknown Runtime control request");
    if (!this.synced.length) throw new Error(`Native sync is not enabled for ${this.options.root}; run cohub runtime up there`);
    const filter: ImportFilter = {
      ...(Array.isArray(message.harnesses) && message.harnesses.length ? { harnesses: message.harnesses as Harness[] } : {}),
      ...(typeof message.nativeSessionId === "string" && message.nativeSessionId ? { nativeSessionId: message.nativeSessionId } : {}),
    };
    if (message.command === "pause") return this.ingest.pauseImport();
    if (message.command === "start") return await this.ingest.startImport(filter, typeof message.concurrency === "number" ? message.concurrency : DEFAULT_IMPORT_CONCURRENCY);
    const plan = await this.ingest.plan(filter);
    return {
      files: plan.length,
      bytes: plan.reduce((sum, candidate) => sum + candidate.size, 0),
      // Enough to show what an import would bring in; the full list stays in the Runtime.
      sample: plan.slice(0, 20).map(({ harness, path, nativeSessionId, mtimeMs, size }) => ({ harness, path, nativeSessionId, mtimeMs, size })),
    };
  }

  private async reload(): Promise<NativeStatus> {
    await this.refreshScope();
    this.options.config = await readNativeConfig(this.options.stateRoot, this.options.identity);
    this.ingest.configure(this.synced, this.options.config?.enabledAt ?? new Date().toISOString());
    this.codex.enabled = Boolean(this.options.config?.codexShared) && this.options.harnesses.includes("codex");
    if (this.codex.enabled) void this.codex.get();
    if (this.options.harnesses.includes("pi")) this.extension = await piExtensionState().catch(() => "missing" as const);
    return this.status();
  }

  private scheduleScopeRefresh(): void {
    this.scopeTimer ??= setTimeout(() => { this.scopeTimer = null; void this.refreshScope(); }, SCOPE_DEBOUNCE_MS);
    this.scopeTimer.unref?.();
  }

  /** Keep the previous exclusions on a failed refresh, but never start a machine without its binding. */
  private refreshScope(startup = false): Promise<void> {
    const { machine, root, spaceId, identity } = this.options;
    this.scope = this.scope.then(async () => {
      if (machine) {
        const spaces = servedSpaces();
        if (!spaces.some((space) => space.spaceId === spaceId && space.root === root)) throw new Error("Machine folder no longer served");
        this.ingest.exclude(spaces.map((space) => space.root));
      } else {
        const { bindings } = await readRuntimeSpaceBindings();
        this.ingest.exclude(bindings.filter((binding) => binding.key === identity && binding.spaceId !== spaceId).map((binding) => binding.root));
      }
    }).catch((error) => {
      if (startup && machine) throw error;
      this.options.diagnostics.log("warn", "native.bindings_unreadable", { error: serializeDiagnosticError(error) }, { component: "native" });
    });
    return this.scope;
  }

  async close(signal: AbortSignal): Promise<void> {
    this.lifetime.abort();
    if (this.scopeTimer) clearTimeout(this.scopeTimer);
    for (const stream of this.streams.values()) stream.progress.dispose();
    for (const preview of this.filePreviews.values()) { preview.progress.dispose(); if (preview.timer) clearTimeout(preview.timer); }
    await Promise.allSettled([this.pi.close(), this.codex.close(), this.executor.warm.close(), this.ingest.close(signal)]);
    this.tasks.close();
  }

  private sink(harness: Harness, nativeSessionId: string) {
    return (progress: NativeTurnProgress) => {
      const running = this.ingest.running(harness, nativeSessionId);
      if (!running?.sessionId || !running.runningTurnId || !this.send) return null;
      return this.send({ type: "progress", sessionId: running.sessionId, turnId: running.runningTurnId, progress }).catch(() => ({ accepted: false }));
    };
  }

  /**
   * A connected Pi. A user prompt starting and the agent settling are the two moments its file has
   * something to persist; everything between streams as a preview of a Turn someone runs there.
   */
  private onPiEvent(link: PiSessionLink, event: Record<string, unknown>): void {
    const key = `pi:${link.sessionId}`;
    const type = text(event.type);
    if (type === PROVIDER_RESPONSE) {
      const headers = Object.fromEntries(Object.entries(record(event.headers)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      const provider = text(event.provider) || "pi";
      this.executor.limits.report("pi", anthropicHeaderLimits(headers, provider) ?? codexHeaderLimits(headers, provider));
      return;
    }
    const userPrompt = type === "message_end" && record(event.message).role === "user";
    if (userPrompt || type === "agent_settled") { if (link.sessionFile) this.ingest.touch(link.sessionFile); }
    if (type === "agent_start") this.endStream(key);
    // An automatic retry follows `agent_end` within the same Turn; only settling ends it.
    if (type === "agent_settled") { this.endStream(key); return; }
    this.ingest.alive("pi", link.sessionId);
    // A Turn Cohub runs streams through its own execution; this is only a terminal user's Turn.
    if (!this.ingest.running("pi", link.sessionId) && !userPrompt && !this.streams.has(key)) return;
    this.stream(key, "pi", link.sessionId).translator.push(event);
  }

  private host(state: TranscriptState): HostActivity | null {
    const activity = this.executor.warm.activity(state.harness, state.nativeSessionId);
    return activity?.lifecycle && !activity.closed ? activity : null;
  }

  private onHostReply(binding: HostBinding, event: Record<string, unknown>): void {
    const { harness, nativeSessionId } = binding;
    const key = `${harness}:${nativeSessionId}`;
    if (event.type === "system" && event.subtype === "init") this.endStream(key);
    this.ingest.alive(harness, nativeSessionId);
    this.stream(key, harness, nativeSessionId, (emit) => streamJsonTranslator(emit, binding.identity)).translator.push(event);
    if (event.type !== "result") return;
    this.endStream(key);
    const path = this.ingest.transcript(harness, nativeSessionId)?.path;
    if (path) this.ingest.touch(path);
  }

  private stream(key: string, harness: Harness, nativeSessionId: string, translate?: (emit: (update: RuntimeExecutionEvent) => void) => Translator): Stream {
    let stream = this.streams.get(key);
    if (!stream) {
      const progress = new LiveProgress(this.sink(harness, nativeSessionId), STREAM_INTERVAL_MS);
      const emit = (update: RuntimeExecutionEvent) => progress.apply(update);
      stream = { progress, translator: translate ? translate(emit) : harness === "pi" ? piTranslator(emit) : codexTranslator(emit, { provider: null, model: null }) };
      this.streams.set(key, stream);
    }
    return stream;
  }

  private endStream(key: string): void {
    this.streams.get(key)?.progress.dispose();
    this.streams.delete(key);
  }

  private endFilePreview(path: string): void {
    const preview = this.filePreviews.get(path);
    if (!preview) return;
    preview.progress.dispose();
    if (preview.timer) clearTimeout(preview.timer);
    this.filePreviews.delete(path);
  }

  private observeCodex(channel: CodexChannel): void {
    const offEvent = channel.onEvent((event) => this.onCodexEvent(event));
    const offClose = channel.onClose(() => {
      offEvent(); offClose();
      // Subscriptions die with the connection; the next activity in a rollout reconnects.
      const lost = new Set([...this.watched.keys(), ...this.active]);
      this.watched.clear();
      this.active.clear();
      for (const key of [...this.streams.keys()]) if (key.startsWith("codex:")) this.endStream(key);
      for (const threadId of lost) this.ingest.controlChanged("codex", threadId);
    });
    void channel.request("thread/loaded/list", {}).then((result) => {
      for (const threadId of Array.isArray(result.data) ? result.data : []) if (typeof threadId === "string") void this.watchCodexThread(channel, threadId, false);
    }).catch(() => undefined);
  }

  private async watchCodexThread(channel: CodexChannel, threadId: string, busy: boolean): Promise<void> {
    if (this.watched.has(threadId)) return;
    const read = await channel.request("thread/read", { threadId }).catch(() => null);
    const thread = record(read?.thread);
    if (!busy && record(thread.status).type !== "active") return;
    // Only this project's conversations; sub-agents and ephemeral threads are not chats.
    if (!this.ingest.owns(text(thread.cwd)) || thread.parentThreadId || thread.ephemeral === true) return;
    this.active.add(threadId);
    if (this.codex.driving.has(threadId)) return;
    this.watched.set(threadId, { path: text(thread.path) || null });
    this.ingest.controlChanged("codex", threadId);
    await this.codex.join(threadId).catch((error: unknown) => {
      this.watched.delete(threadId);
      this.options.diagnostics.log("debug", "native.codex_join_failed", { error: serializeDiagnosticError(error) }, { harness: "codex" });
    });
  }

  private onCodexEvent(event: CodexEvent & { id?: string | number }): void {
    // Approvals of other clients' Turns are theirs to answer.
    if (event.id != null) return;
    const threadId = text(event.params.threadId);
    if (!threadId) return;
    if (event.method === "thread/status/changed") {
      if (record(event.params.status).type === "active") void this.codex.get().then((channel) => channel && this.watchCodexThread(channel, threadId, true));
      return;
    }
    const watched = this.watched.get(threadId);
    // A Turn Cohub runs streams through its own execution.
    if (!watched || this.codex.driving.has(threadId)) return;
    this.ingest.alive("codex", threadId);
    const key = `codex:${threadId}`;
    if (event.method === "turn/started") this.endStream(key);
    if (event.method === "turn/completed") {
      this.endStream(key);
      if (watched.path) this.ingest.touch(watched.path);
      void this.codex.release(threadId);
      return;
    }
    this.stream(key, "codex", threadId).translator.push(event);
  }

  /**
   * A terminal Pi runs many Turns in one process; once the ledger knows which one is running, its
   * tools are told, so a `cohub` call from a tool names the right Space, Session and Turn.
   */
  private onRunning(state: TranscriptState, turnId: string | null): void {
    if (!turnId) this.endFilePreview(state.path);
    if (state.harness !== "pi" || !state.sessionId || !this.pi.find(state.nativeSessionId)) return;
    void this.pi.context(state.nativeSessionId, { COHUB_SPACE_ID: this.options.spaceId, COHUB_SESSION_ID: state.sessionId, COHUB_TURN_ID: turnId }).catch(() => undefined);
  }

  /**
   * A running Turn's file grew. A connected client streams it already; otherwise the preview is
   * read from the file, at a pace set by a timer, not by every write.
   */
  private onGrowth(state: TranscriptState): void {
    this.ingest.alive(state.harness, state.nativeSessionId);
    if (state.harness === "codex" && this.codex.enabled && !this.watched.has(state.nativeSessionId)) void this.codex.get();
    const streamed = state.harness === "pi" ? this.pi.find(state.nativeSessionId) !== null : this.watched.has(state.nativeSessionId);
    if (streamed) return;
    let preview = this.filePreviews.get(state.path);
    if (!preview) {
      preview = { progress: new LiveProgress(this.sink(state.harness, state.nativeSessionId), 0), timer: null, readMs: 0 };
      this.filePreviews.set(state.path, preview);
    }
    const entry = preview;
    // A preview re-reads the file; a long transcript is previewed less often, so it costs a bounded share of time.
    entry.timer ??= setTimeout(() => {
      if (!state.runningTurnId) { this.endFilePreview(state.path); return; }
      const startedAt = performance.now();
      void readTranscript(state.path, state.harness).then((transcript) => {
        if (!state.runningTurnId) { this.endFilePreview(state.path); return; }
        const tail = transcript.turns.at(-1);
        entry.progress.replace((tail?.messages ?? []).map((message) => ({ content: message.content, provider: message.provider ?? null, model: message.model ?? null })));
      }).catch(() => undefined).finally(() => {
        entry.readMs = performance.now() - startedAt;
        // Growth during the read schedules the next one only now: reads never overlap.
        entry.timer = null;
      });
    }, Math.max(FILE_PREVIEW_INTERVAL_MS, FILE_PREVIEW_COST_FACTOR * entry.readMs));
    entry.timer.unref?.();
  }
}
