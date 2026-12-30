import { hostname } from "node:os";
import { createLogger } from "@cohub/infra/logging";
import {
  SandboxRpcError,
  SandboxConnectionConfigError,
  getSandboxClientBinding,
  getSandboxClientConnection,
  hasPendingSandboxRequests,
  machineSandboxBinding,
  disconnectSandboxWsClient,
  resolveSandboxConnectionOptions,
  startSandboxWsClient,
  waitForSandboxConnection,
  type SandboxConnection,
  type SandboxConnectionOptions,
} from "@cohub/sandbox-client";
import type { RpcEventPayload, RpcMethod, RpcRequestMap } from "@cohub/protocol/sandbox";
import { createSandboxActivityTracker, createSandboxLifecycleController } from "@cohub/sandbox-controller";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { getSpaceSandboxBySpaceId } from "./space-sandboxes.js";

const logger = createLogger({ serviceName: "cohub-api" });
const sandboxLifecycle = createSandboxLifecycleController({ db, infra: null });
const sandboxActivityTracker = createSandboxActivityTracker({
  recordActivity: (input) => sandboxLifecycle.recordActivity(input),
  onError: (error, input) => {
    logger.warn(
      `[SandboxActivity] failed to record api rpc activity spaceId=${input.spaceId} method=${input.rpcMethod ?? "unknown"}: ${error instanceof Error ? error.message : String(error)}`,
    );
  },
});

// Identity the API presents when attaching to a sandbox session. Kept distinct
// from the agent instance id so sandbox-side logs/ownership are attributable.
const API_IDENTITY = `api-${process.env.POD_NAME || hostname() || "unknown"}`;

// Web fs calls are interactive: fail fast when the local sandbox is offline
// rather than hanging the request. The relay reconnects on its own.
const CONNECT_TIMEOUT_MS = 6_000;
const IDLE_TTL_MS = 5 * 60_000;

/**
 * Raised when a space's local sandbox is not currently reachable (runner
 * offline / relay not connected). Callers map this to a 409: the user's machine
 * being away is a Space state, not a server fault, so it stays out of 5xx.
 */
export class SandboxOfflineError extends Error {
  constructor(public readonly spaceId: string, cause?: unknown) {
    super("local sandbox is offline");
    this.name = "SandboxOfflineError";
    if (cause) this.cause = cause;
  }
}

type PoolEntry = {
  spaceId: string;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  bindingKey?: string;
  bindingCheckedAt: number;
  connecting?: Promise<SandboxConnection>;
};
const entries = new Map<string, PoolEntry>();
// A Space on no machine reaches no machine folder; its binding read may stand for this long.
const BINDING_CHECK_MS = 5_000;

async function resolveConnectionOptions(
  spaceId: string,
  loaded?: Awaited<ReturnType<typeof getSpaceSandboxBySpaceId>>,
): Promise<SandboxConnectionOptions> {
  const sandbox = loaded === undefined ? await getSpaceSandboxBySpaceId(spaceId) : loaded;
  try {
    return resolveSandboxConnectionOptions({
      spaceId,
      sandbox,
      signingKey: config.appEncryptionKey,
      workerSecret: config.workerSecret,
      relay: config.relay,
    });
  } catch (error) {
    if (error instanceof SandboxConnectionConfigError) throw new SandboxOfflineError(spaceId, error);
    throw error;
  }
}

function disconnectEntry(spaceId: string, reason: string) {
  const entry = entries.get(spaceId);
  if (entry?.idleTimer) clearTimeout(entry.idleTimer);
  entries.delete(spaceId);
  disconnectSandboxWsClient(spaceId, reason);
}

/** Drop this process's connection to a Space whose binding changed, cache included. */
export function dropSpaceSandboxConnection(spaceId: string, reason: string) {
  disconnectEntry(spaceId, reason);
}

function scheduleIdleEviction(entry: PoolEntry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    const current = entries.get(entry.spaceId);
    if (!current) return;
    if (Date.now() - current.lastUsedAt < IDLE_TTL_MS || hasPendingSandboxRequests(current.spaceId)) {
      scheduleIdleEviction(current);
      return;
    }
    disconnectEntry(current.spaceId, "api sandbox pool idle eviction");
  }, IDLE_TTL_MS);
  // Eviction is housekeeping; it must not keep the process alive.
  entry.idleTimer.unref();
}

function touch(spaceId: string): PoolEntry {
  const existing = entries.get(spaceId);
  const entry = existing ?? { spaceId, lastUsedAt: Date.now(), idleTimer: null, bindingCheckedAt: 0 };
  entry.lastUsedAt = Date.now();
  if (!existing) entries.set(spaceId, entry);
  scheduleIdleEviction(entry);
  return entry;
}

/** What the pooled connection was opened for; a Space rebound since must not reuse it. Empty when it reaches no machine. */
const bindingKey = (sandbox: Awaited<ReturnType<typeof getSpaceSandboxBySpaceId>>) =>
  sandbox?.machineId ? `${sandbox.machineId}\0${sandbox.machineRoot ?? ""}\0${sandbox.machineBinding ?? ""}` : "";

function connectionMatchesBinding(spaceId: string, expected: string): boolean {
  const actual = getSandboxClientBinding(spaceId);
  // An untracked connection (a test double, or one opened before bindings) only stands for a Space on no machine.
  return actual === undefined ? expected === "" : actual === expected;
}

async function establishConnection(spaceId: string, entry: PoolEntry): Promise<SandboxConnection> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (entries.get(spaceId) !== entry) return ensureConnection(spaceId);
    const sandbox = await getSpaceSandboxBySpaceId(spaceId);
    if (entries.get(spaceId) !== entry) return ensureConnection(spaceId);
    const key = bindingKey(sandbox);
    const expected = sandbox?.machineId ? machineSandboxBinding(sandbox) : "";
    const existing = getSandboxClientConnection(spaceId);
    if (existing) {
      if (connectionMatchesBinding(spaceId, expected) && (entry.bindingKey === undefined || entry.bindingKey === key)) {
        entry.bindingKey = key;
        entry.bindingCheckedAt = Date.now();
        return existing;
      }
      disconnectSandboxWsClient(spaceId, "The Space was bound to another folder or machine");
    }
    const connectionOptions = await resolveConnectionOptions(spaceId, sandbox);
    if (entries.get(spaceId) !== entry) return ensureConnection(spaceId);
    // Read once more: another API instance may have rebound the Space since the first read.
    if (bindingKey(await getSpaceSandboxBySpaceId(spaceId)) !== key || getSandboxClientConnection(spaceId)) continue;
    entry.bindingKey = key;
    entry.bindingCheckedAt = Date.now();
    await startSandboxWsClient({
      spaceId,
      ...connectionOptions,
      identity: API_IDENTITY,
      hooks: { onRefreshConnection: () => resolveConnectionOptions(spaceId) },
    });
    try {
      const connection = await waitForSandboxConnection(spaceId, CONNECT_TIMEOUT_MS);
      // Verify again once connected: a rebind may have landed while the socket was opening.
      const settled = await getSpaceSandboxBySpaceId(spaceId);
      if (bindingKey(settled) !== key || !connectionMatchesBinding(spaceId, expected)) {
        entry.bindingKey = undefined;
        entry.bindingCheckedAt = 0;
        continue;
      }
      entry.bindingCheckedAt = Date.now();
      return connection;
    } catch (error) {
      entry.bindingKey = undefined;
      entry.bindingCheckedAt = 0;
      throw new SandboxOfflineError(spaceId, error);
    }
  }
  throw new SandboxOfflineError(spaceId, new Error("The Space kept changing while connecting"));
}

async function ensureConnection(spaceId: string): Promise<SandboxConnection> {
  const entry = touch(spaceId);
  const existing = getSandboxClientConnection(spaceId);
  if (existing && entry.bindingKey === "" && Date.now() - entry.bindingCheckedAt < BINDING_CHECK_MS) return existing;
  if (entry.connecting) return entry.connecting;
  const connect = establishConnection(spaceId, entry).finally(() => {
    if (entry.connecting === connect) entry.connecting = undefined;
  });
  entry.connecting = connect;
  return connect;
}

export async function getSandboxCapabilities(spaceId: string) {
  return (await ensureConnection(spaceId)).capabilities;
}

/**
 * Issue a single sandbox RPC on behalf of a web/API request. Connection
 * failures surface as SandboxOfflineError; RPC-level failures surface as the
 * original SandboxRpcError for the caller to translate.
 */
export async function callSandboxRpc<M extends RpcMethod>(
  spaceId: string,
  method: M,
  params: RpcRequestMap[M]["params"],
  options?: { onEvent?: (event: RpcEventPayload) => void },
): Promise<RpcRequestMap[M]["result"]> {
  const connection = await ensureConnection(spaceId);
  try {
    return await sandboxActivityTracker.track(
      { spaceId, reason: "rpc", rpcMethod: method },
      () => connection.request(method, params, {
        spaceId,
        sandboxId: connection.sandboxId,
        onEvent: options?.onEvent,
      }),
    );
  } catch (error) {
    if (error instanceof SandboxRpcError && error.rpcErrorCode === "IO_ERROR" && error.transportReason !== undefined) {
      // Connection dropped mid-flight; treat as offline for a clean retry story.
      logger.warn(`[SandboxRpc] rpc transport error spaceId=${spaceId} method=${method}: ${error.message}`);
      throw new SandboxOfflineError(spaceId, error);
    }
    throw error;
  }
}

export { SandboxRpcError };
