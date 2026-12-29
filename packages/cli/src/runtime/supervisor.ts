import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { PassThrough, type Readable } from "node:stream";
import { resolveWebsocketUrl, type LocalHarness, type RuntimeCapabilities } from "@neta-art/cohub";
import { AuthRequiredError, resolveAccessToken } from "../auth.js";
import { createClient } from "../client.js";
import { currentIdentityKey } from "../space.js";
import { machineRuntimeAccess } from "../machine/runtime-access.js";
import { CLI_VERSION } from "../version.js";
import { ensureSandboxdBinary } from "../commands/sandboxd-binary.js";
import type { CatalogCache } from "./model-catalog.js";
import { serveRuntime, type Execution } from "./connection.js";
import { discoverHarnesses, refreshHarnesses, type HarnessExecutables } from "./harnesses/index.js";
import { RuntimeDiagnostics, serializeDiagnosticError, type RuntimeDiagnostic, type RuntimeDiagnosticLevel } from "./diagnostics.js";
import { ownRuntimeInstance, requestRuntimeHandoff, requestRuntimeInstance, runtimeInstanceDirectory, UNCONFIRMED_WORK, type RuntimeInstanceHandle } from "./instance.js";
import { createRuntimeUpdater } from "./detached.js";
import { readRuntimePreferences } from "./preferences.js";
import { createDiagnosticConsole, type RuntimeSummary } from "./presentation.js";
import { join } from "node:path";
import { RuntimeArchiveStore } from "./archive-store.js";
import { appendCliToPath } from "./cli-path.js";
import { readNativeConfig, runtimeStateRoot } from "./native/config.js";
import { NativeRuntime } from "./native/daemon.js";

const DISPLAY_ANSWER_MS = 10_000;
const ACTIVITY_MS = 60_000;
const TAKEOVER_MS = 60_000;

export type RuntimeLaunch = {
  spaceId: string;
  root: string;
  identity: string;
  harnesses: LocalHarness[];
  executables: HarnessExecutables;
  capabilities?: RuntimeCapabilities;
  catalogCache?: CatalogCache;
  background: boolean;
  verbose?: boolean;
  /** Start importing earlier conversations as soon as the Runtime is connected. */
  importHistory?: boolean;
  display?: string;
  resume?: { runtimeId: string; takeOver?: boolean };
  skipUpdate?: string;
  /** Started by this machine for a Space it serves: signs in as the machine, whose sandboxd has the files. */
  machine?: boolean;
};

export function sandboxOutputLevel(value: unknown, stream: "stdout" | "stderr"): RuntimeDiagnosticLevel {
  const level = typeof value === "string" ? value.toLowerCase() : "";
  if (["debug", "info", "warn", "error"].includes(level)) return level as RuntimeDiagnosticLevel;
  return stream === "stderr" ? "warn" : "debug";
}

/**
 * Windows cannot hand sandboxd an extra inherited pipe, so control frames use a
 * named pipe instead. Only the first client is accepted; the name is unguessable.
 */
async function listenWindowsControlPipe() {
  const path = `\\\\.\\pipe\\cohub-sandboxd-${randomUUID()}`;
  const stream = new PassThrough();
  const server = createServer((socket) => {
    server.close();
    socket.on("error", () => stream.end());
    socket.pipe(stream);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => { server.removeListener("error", reject); resolve(); });
  });
  return { path, stream, close: () => { server.close(); stream.end(); } };
}

export async function runRuntime(config: RuntimeLaunch, onState: (status: RuntimeSummary) => void, externalSignal?: AbortSignal, onDiagnostic?: (event: RuntimeDiagnostic) => void): Promise<string | undefined> {
  const controller = new AbortController();
  const signal = externalSignal ? AbortSignal.any([externalSignal, controller.signal]) : controller.signal;
  const stop = () => controller.abort();
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  appendCliToPath();
  const access = config.machine ? machineRuntimeAccess(config.spaceId) : null;
  const client = access?.client ?? createClient();
  const space = client.space(config.spaceId);
  const stateRoot = runtimeStateRoot(config.spaceId);
  const archives = new RuntimeArchiveStore(join(stateRoot, "archives"), space);
  const consoleSink = config.background ? undefined : createDiagnosticConsole(config.verbose);
  const diagnostics = new RuntimeDiagnostics({
    root: stateRoot, spaceId: config.spaceId, runtimeId: config.resume?.runtimeId ?? randomUUID(), resumed: Boolean(config.resume),
    onEvent: (event) => { consoleSink?.(event); onDiagnostic?.(event); },
  });
  archives.setErrorReporter((error, index) => diagnostics.log("warn", "archive.upload_pending", { error: serializeDiagnosticError(error) }, {
    component: "archive", sessionId: index?.sessionId, turnId: index?.turnId, harness: index?.harness,
  }));
  const native = new NativeRuntime({
    spaceId: config.spaceId, root: config.root, stateRoot, harnesses: config.harnesses, executables: config.executables,
    machine: config.machine, identity: config.identity, config: await readNativeConfig(stateRoot, config.identity).catch(() => null),
    archives, projectionSource: space, diagnostics,
  });
  let status: RuntimeSummary = {
    spaceId: config.spaceId, root: config.root, runtimeId: diagnostics.runtimeId,
    pid: process.pid, version: CLI_VERSION, harnesses: config.harnesses, background: config.background,
    ...(config.display ? { display: config.display } : {}),
    ...(config.resume ? { handoff: true } : {}),
    state: "starting", harnessConnected: false, workspaceConnected: false,
    diagnosticsPath: diagnostics.directory,
  };
  const summary = (): RuntimeSummary => ({ ...status, native: native.status() });
  let instance: RuntimeInstanceHandle | undefined;
  let hasBeenReady = false;
  const update = (patch: Partial<RuntimeSummary>) => {
    const next = { ...status, ...patch };
    if (next.state !== "stopping" && next.state !== "attention") next.state = next.harnessConnected && next.workspaceConnected ? "ready" : hasBeenReady ? "reconnecting" : "starting";
    if (JSON.stringify(status) === JSON.stringify(next)) return;
    const becameReady = next.state === "ready" && status.state !== "ready";
    status = next;
    if (becameReady) {
      hasBeenReady = true;
      diagnostics.log("info", "runtime.available");
      if (next.handoff && !yielding) {
        next.handoff = undefined;
        if (config.resume?.takeOver) diagnostics.log("info", "runtime.handoff_completed", { version: CLI_VERSION });
      }
    }
    onState({ ...status });
    instance?.changed();
  };
  let bridgeTask: Promise<void> | undefined;
  let retryDisconnectedBridge: (() => void) | undefined;
  let nativeStarted = false;
  let tokenInFlight: Promise<string> | null = null;
  const executions = new Map<string, Execution>();
  const handoff: { prepare: ((commit: () => boolean) => Promise<boolean>) | null } = { prepare: null };
  let yielding = null as { version: string; torn: () => void } | null;
  let stopAfterHandoff: boolean | undefined;
  const handoffTimer = config.resume ? setTimeout(() => { if (!yielding) update({ handoff: undefined }); }, TAKEOVER_MS) : undefined;
  const bridgeProcesses = new Set<string>();
  const quiet = () => !executions.size && !native.status().running && !native.status().background && !bridgeProcesses.size;
  const idle = async () => status.state === "ready" && !yielding && !status.displayOnRequest && quiet()
    && native.status().import.state !== "running" && !await native.executor.results.unconfirmed();
  const updater = config.background && !config.machine ? createRuntimeUpdater({
    spaceId: config.spaceId, root: config.root, identity: config.identity, runtimeId: status.runtimeId,
    harnesses: config.harnesses, executables: config.executables,
    auto: process.env.COHUB_CLI_AUTO_UPDATE !== "0", skip: config.skipUpdate,
    display: () => status.display, idle,
    pending: (version) => update({ update: version }),
    log: (level, event, data) => diagnostics.log(level, event, data),
  }) : null;
  const yieldTo = async (runtimeId: unknown) => {
    const successor = updater?.launching;
    if (!successor || runtimeId !== status.runtimeId) throw new Error("Runtime handoff refused");
    const busy = () => { updater.defer(); return new Error("Runtime is busy; it updates once idle"); };
    if (!await idle() || status.display !== successor.display) throw busy();
    let torn!: Promise<void>;
    // Runs as the Gateway confirms, so nothing can start between this last check and the disconnect.
    const commit = () => {
      if (!quiet() || status.display !== successor.display || status.state === "stopping") return false;
      torn = new Promise<void>((resolve) => { yielding = { version: successor.version, torn: resolve }; });
      diagnostics.log("info", "runtime.handoff_yielded", { version: successor.version });
      update({ handoff: true });
      stop();
      return true;
    };
    let committed: boolean;
    try { committed = handoff.prepare ? await handoff.prepare(commit) : commit(); }
    catch (error) { updater.defer(); throw error; }
    if (!committed) throw busy();
    await torn;
  };
  let bridgeControl: { features: string[]; send: (frame: object) => void } | null = null;
  let workspace: { url: string; token: string } | null = null;
  let displayAnswer: ((frame: { spec: string; error?: string }) => void) | null = null;
  const applyKeepAwake = async () => {
    if (bridgeControl?.features.includes("keepAwake")) bridgeControl.send({ type: "keepAwake", enabled: (await readRuntimePreferences()).keepAwake });
  };
  const setDisplay = async (spec: string) => {
    if (bridgeControl && !bridgeControl.features.includes("display")) throw new Error("This Runtime cannot change its screen while running; reconnect it");
    if (!spec) update({ display: undefined, displayOnRequest: undefined, displayNeeds: undefined });
    if (!bridgeControl) {
      if (!spec) return summary();
      throw new Error("The file bridge is restarting; try again");
    }
    const { send } = bridgeControl;
    const before = status.displayOnRequest;
    if (spec) update({ displayOnRequest: true });
    const frame = await new Promise<{ spec: string; error?: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        displayAnswer = null;
        if (spec) send({ type: "display", spec: "" });
        update({ display: undefined, displayOnRequest: undefined, displayNeeds: undefined });
        reject(new Error("The file bridge did not answer"));
      }, DISPLAY_ANSWER_MS);
      displayAnswer = (answer) => {
        if (!answer.error && answer.spec !== spec) return;
        clearTimeout(timer); displayAnswer = null; resolve(answer);
      };
      send({ type: "display", spec });
    });
    if (frame.error) {
      update({ displayOnRequest: before });
      throw new Error(frame.error);
    }
    return summary();
  };
  const token = (forceRefresh = false) => {
    if (access) return access.token(forceRefresh);
    tokenInFlight ??= (async () => {
      if (currentIdentityKey() !== config.identity) throw new AuthRequiredError("Runtime account changed; sign in to the original account");
      const value = await resolveAccessToken({ forceRefresh });
      if (!value) throw new AuthRequiredError();
      if (currentIdentityKey() !== config.identity) throw new AuthRequiredError("Runtime account changed");
      return value;
    })().finally(() => { tokenInFlight = null; });
    return tokenInFlight;
  };
  const cache = config.catalogCache ?? {};
  const prepare = () => Promise.all([
    config.machine ? "" : ensureSandboxdBinary({ onStatus: (message) => diagnostics.log("info", "sandboxd.download", { message }) }),
    config.capabilities ?? discoverHarnesses(config.harnesses, config.executables, config.root, undefined, cache),
  ]);
  let prepared: ReturnType<typeof prepare> | undefined;
  const directory = runtimeInstanceDirectory(config.identity, config.spaceId);
  try {
    let predecessor: string | undefined;
    if (config.resume?.takeOver) {
      onState({ ...status });
      prepared = prepare();
      await prepared;
      predecessor = await requestRuntimeHandoff(directory, config.resume.runtimeId);
      if (!predecessor) throw new Error("The Runtime to take over is no longer running");
    }
    instance = await ownRuntimeInstance(directory, summary, async (force) => {
      if (yielding) { stopAfterHandoff = force; return; }
      if (!force && await native.executor.results.unconfirmed()) throw new Error(`${UNCONFIRMED_WORK}. Use down --yes to stop; results and files are retained`);
      update({ state: "stopping" });
      setTimeout(stop, 30);
    }, (action, message) => {
      if (action === "display") return yielding ? Promise.reject(new Error("The Runtime is updating; try again in a moment")) : setDisplay(String(message.spec ?? ""));
      if (action === "keepAwake") return applyKeepAwake();
      if (action === "workspace") return Promise.resolve(status.state === "ready" ? workspace : null);
      if (action === "handoff") return yieldTo(message.runtimeId);
      if (action === "update") {
        if (!updater) return Promise.reject(new Error("This Runtime runs in a terminal; restart it there to update"));
        const { version, node, entry, sandboxd } = message;
        if (typeof version !== "string" || typeof node !== "string" || typeof entry !== "string" || sandboxd !== undefined && typeof sandboxd !== "string") return Promise.reject(new Error("Invalid update request"));
        return updater.request({ version, node, entry, sandboxd });
      }
      return native.control(action, message);
    }, predecessor);
    if (predecessor) await native.control("reload", {}).catch((error: unknown) => diagnostics.log("warn", "native.config_unreadable", { error: serializeDiagnosticError(error) }));
    onState({ ...status });
    diagnostics.log("info", "runtime.cli_started", { platform: process.platform, node: process.versions.node, harnesses: config.harnesses });
    if (config.resume && !config.resume.takeOver) diagnostics.log("warn", "runtime.handoff_resumed", { version: config.skipUpdate });
    const [binary, capabilities] = await (prepared ?? prepare());
    signal.throwIfAborted();
    const url = new URL(resolveWebsocketUrl()); url.pathname = url.pathname.replace(/\/ws$/, "/runtime/relay");
    const relay = new URL(url); relay.pathname = relay.pathname.replace(/\/runtime\/relay$/, "/sandbox/relay");

    const runBridge = async () => {
      let attempts = 0;
      while (!signal.aborted) {
        // A bridge may only register while this process owns the Harness lease.
        if (!status.harnessConnected) { await delay(500, undefined, { signal }).catch(() => undefined); continue; }
        const startedAt = Date.now();
        let refreshTimer: ReturnType<typeof setTimeout> | undefined;
        let probeTimer: ReturnType<typeof setTimeout> | undefined;
        let managed = false;
        let childStopped = false;
        let bridgeDisconnected = false;
        let terminating = false;
        let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
        let controlPipe: Awaited<ReturnType<typeof listenWindowsControlPipe>> | null = null;
        try {
          const initialToken = await token();
          signal.throwIfAborted();
          if (process.platform === "win32") controlPipe = await listenWindowsControlPipe();
          const spawnedScreen = status.display ?? "";
          const localToken = randomBytes(32).toString("base64url");
          const bridge = spawn(binary, ["--local", "--space", config.spaceId, "--root", config.root, "--relay", process.env.COHUB_RELAY_URL?.trim() || relay.toString()], {
            stdio: controlPipe ? ["pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe", "pipe"],
            windowsHide: true,
            env: { ...process.env, COHUB_RELAY_TOKEN: initialToken, COHUB_LOCAL_TOKEN: localToken, COHUB_RUNTIME_ID: status.runtimeId, COHUB_LOG_FORMAT: "json", COHUB_RUNTIME_MANAGED: "1", COHUB_DISPLAY: spawnedScreen, ...(controlPipe ? { COHUB_RUNTIME_CONTROL_PIPE: controlPipe.path } : {}) },
          });
          bridge.stdin?.on("error", () => undefined);
          const closed = new Promise<void>((resolve) => {
            let drainTimer: ReturnType<typeof setTimeout> | undefined;
            bridge.once("error", (error) => diagnostics.log("error", "sandboxd.process_error", { error: serializeDiagnosticError(error) }));
            bridge.once("exit", (code, exitSignal) => {
              childStopped = true;
              clearTimeout(recoveryTimer); recoveryTimer = undefined;
              if (!signal.aborted) diagnostics.log("warn", "sandboxd.process_exit", { code, signal: exitSignal });
              // Descendants may still hold inherited pipes. After draining buffered
              // output, close only our ends so supervision can continue.
              drainTimer = setTimeout(() => {
                diagnostics.log("warn", "sandboxd.stdio_drain_timeout");
                for (const stream of bridge.stdio) stream?.destroy();
              }, 1000);
            });
            bridge.once("close", () => {
              childStopped = true;
              clearTimeout(drainTimer);
              resolve();
            });
          });
          for (const streamName of ["stdout", "stderr"] as const) {
            const stream = bridge[streamName];
            if (!stream) continue;
            const lines = createInterface({ input: stream });
            lines.on("line", (line) => {
              let parsed: Record<string, unknown> | null = null;
              try {
                const value: unknown = JSON.parse(line);
                if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
              } catch { /* Compatibility with text loggers. */ }
              const data = parsed ? Object.fromEntries(Object.entries(parsed).filter(([key]) => !["msg", "level", "time"].includes(key))) : {};
              if (typeof parsed?.processId === "string") {
                if (parsed.msg === "process:start") bridgeProcesses.add(parsed.processId);
                else if (parsed.msg === "process:exit") bridgeProcesses.delete(parsed.processId);
              }
              diagnostics.log(sandboxOutputLevel(parsed?.level, streamName), "sandboxd.log", { ...data, message: parsed?.msg ?? line }, { component: "sandboxd" });
            });
          }
          const control = controlPipe ? controlPipe.stream : bridge.stdio[3] as Readable;
          const events = createInterface({ input: control });
          events.on("line", (line) => {
            try {
              const event = JSON.parse(line);
              if (event.type === "hello") managed = true;
              if (event.type === "features") {
                bridgeControl = { features: event.features, send: (frame) => bridge.stdin?.write(`${JSON.stringify(frame)}\n`) };
                void applyKeepAwake().catch(() => undefined);
                if ((status.display ?? "") !== spawnedScreen) bridgeControl.send({ type: "display", spec: status.display ?? "" });
              }
              if (event.type === "local" && Number.isInteger(event.port)) {
                workspace = { url: `http://127.0.0.1:${event.port}`, token: localToken };
                update({ direct: true });
              }
              if (event.type === "display") {
                update({ display: event.spec || undefined, displayNeeds: event.needs?.length ? event.needs : undefined });
                displayAnswer?.(event);
              }
              if (event.type === "connected" || event.type === "disconnected") {
                const connected = event.type === "connected";
                bridgeDisconnected = !connected;
                update({ workspaceConnected: connected });
                diagnostics.log(connected ? "info" : "warn", `sandboxd.${event.type}`);
                retryDisconnectedBridge?.();
              }
            } catch { diagnostics.log("warn", "sandboxd.control_invalid"); }
          });
          const refresh = async () => {
            try {
              const next = await token();
              if (!childStopped && managed && !signal.aborted) bridge.stdin?.write(`${JSON.stringify({ type: "auth", token: next })}\n`);
            } catch (error) {
              diagnostics.log("warn", error instanceof AuthRequiredError ? "runtime.auth_required" : "runtime.auth_token_failed", { error: serializeDiagnosticError(error) });
            }
            if (!childStopped && !signal.aborted) refreshTimer = setTimeout(() => void refresh(), 10_000);
          };
          void refresh();
          // Released older sandboxd binaries do not have the private control pipe.
          // Ask the authoritative API instead of parsing human-readable log lines.
          const probe = async () => {
            if (!managed && !childStopped && !signal.aborted) {
              try {
                const remote = await space.getRuntime(undefined, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
                if (!childStopped && !managed) update({ workspaceConnected: remote.runtimeId === status.runtimeId && remote.workspace?.online === true });
              } catch { if (!childStopped && !managed) update({ workspaceConnected: false }); }
            }
            if (!childStopped && !signal.aborted && !managed) probeTimer = setTimeout(() => void probe(), 5000);
          };
          probeTimer = setTimeout(() => void probe(), 1000);
          const terminate = () => {
            if (terminating || childStopped) return;
            terminating = true;
            clearTimeout(recoveryTimer); recoveryTimer = undefined;
            // Windows has no SIGTERM; closing the managed stdin lets sandboxd stop gracefully.
            if (process.platform === "win32") bridge.stdin?.end();
            else bridge.kill("SIGTERM");
            const timeout = setTimeout(() => bridge.kill("SIGKILL"), 3000);
            void closed.finally(() => clearTimeout(timeout));
          };
          // A managed bridge may be sleeping for five minutes after a lease
          // rejection. Retry only after it reports a lost connection and the
          // Harness has regained its lease; a connected bridge stays untouched.
          retryDisconnectedBridge = () => {
            if (signal.aborted || !status.harnessConnected || !bridgeDisconnected || terminating || childStopped) {
              clearTimeout(recoveryTimer);
              recoveryTimer = undefined;
            } else if (!recoveryTimer) {
              // Give the bridge its normal retry and channel reattachment
              // window before replacing a process stuck in config backoff.
              recoveryTimer = setTimeout(() => {
                recoveryTimer = undefined;
                if (!signal.aborted && status.harnessConnected && bridgeDisconnected && !terminating && !childStopped) {
                  diagnostics.log("info", "sandboxd.lease_recovery");
                  terminate();
                }
              }, 30_000);
            }
          };
          signal.addEventListener("abort", terminate, { once: true });
          if (signal.aborted) terminate();
          await closed;
          signal.removeEventListener("abort", terminate);
        } catch (error) {
          if (!signal.aborted) diagnostics.log("warn", "sandboxd.restart_failed", { error: serializeDiagnosticError(error) });
        } finally {
          retryDisconnectedBridge = undefined;
          bridgeControl = null;
          bridgeProcesses.clear();
          workspace = null;
          childStopped = true;
          controlPipe?.close();
          clearTimeout(refreshTimer); clearTimeout(probeTimer);
          clearTimeout(recoveryTimer);
          update({ workspaceConnected: false, direct: undefined });
        }
        if (Date.now() - startedAt > 60_000) attempts = 0;
        const backoff = Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6));
        await delay(backoff / 2 + Math.random() * backoff / 2, undefined, { signal }).catch(() => undefined);
      }
    };
    if (config.machine) update({ workspaceConnected: true });
    else bridgeTask = runBridge();
    const activity = setInterval(() => {
      if (executions.size || native.status().running || native.status().background) bridgeControl?.send({ type: "activity" });
    }, ACTIVITY_MS);
    activity.unref();
    signal.addEventListener("abort", () => clearInterval(activity), { once: true });
    await native.start(signal);
    nativeStarted = true;
    let importRequested = Boolean(config.importHistory);
    await serveRuntime({
      spaceId: config.spaceId, cwd: config.root, url: url.toString(), capabilities,
      refreshCapabilities: (current, target) => refreshHarnesses(current, config.executables, config.root, (harness, error) => diagnostics.log("warn", "runtime.harness_catalog_failed", { harness, error: serializeDiagnosticError(error) }), { target, cache }),
      machine: config.machine, runtimeId: status.runtimeId, diagnostics, token, signal, executor: native.executor, executions, handoff,
      onReady: () => { update({ harnessConnected: true }); retryDisconnectedBridge?.(); },
      onDisconnected: () => { native.connect(null); update({ harnessConnected: false }); retryDisconnectedBridge?.(); },
      onNativeStop: (stop) => { native.stop(stop.sessionId, stop.turnId); },
      onNativeTaskStop: ({ harness, nativeSessionId, taskId }) => { native.tasks.stop({ harness, nativeSessionId, taskId }); },
      onApprovalDecision: (decision) => { native.executor.approvals.decide(decision); },
      onAskSettled: (settled) => { native.executor.asks.settle(settled); },
      onNativeChannel: (send, features) => {
        native.connect(send, features);
        if (!importRequested) return;
        importRequested = false;
        void native.control("import", { command: "start" }).catch((error: unknown) => diagnostics.log("warn", "native.import_failed", { error: serializeDiagnosticError(error) }));
      },
    });
  } catch (error) {
    if (!signal.aborted) {
      if (instance || !config.resume?.takeOver) {
        update({ state: "attention" });
        diagnostics.log("error", "runtime.failed", { error: serializeDiagnosticError(error) });
      }
      throw error;
    }
  } finally {
    controller.abort();
    updater?.close();
    clearTimeout(handoffTimer);
    try {
      await bridgeTask;
      if (nativeStarted) await native.close(AbortSignal.timeout(5_000));
    } finally {
      try {
        if (yielding && updater) {
          yielding.torn();
          const replaced = await instance?.replaced(AbortSignal.any([AbortSignal.timeout(TAKEOVER_MS), updater.failed]));
          if (replaced && stopAfterHandoff !== undefined) await requestRuntimeInstance(directory, "stop", stopAfterHandoff).catch(() => undefined);
        }
        await diagnostics.close();
      } finally {
        try {
          await instance?.close();
        } finally {
          process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop);
        }
      }
    }
  }
  return stopAfterHandoff === undefined ? yielding?.version : undefined;
}
