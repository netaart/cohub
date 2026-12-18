import { hostname } from "node:os";
import { createLogger } from "@cohub/infra/logging";
import {
  SandboxRpcError,
  SandboxConnectionConfigError,
  getSandboxClientConnection,
  hasPendingSandboxRequests,
  disconnectSandboxWsClient,
  resolveSandboxConnectionOptions,
  startSandboxWsClient,
  waitForSandboxConnection,
  type SandboxConnection,
  type SandboxConnectionOptions,
} from "@cohub/sandbox-client";
import type { RpcEventPayload, RpcMethod, RpcRequestMap } from "@cohub/protocol/sandbox";
import { config } from "./config.js";
import { getSpaceSandboxBySpaceId } from "./space-sandboxes.js";

const logger = createLogger({ serviceName: "cohub-api" });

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

type PoolEntry = { spaceId: string; lastUsedAt: number; idleTimer: ReturnType<typeof setTimeout> | null; bindingKey?: string };
const entries = new Map<string, PoolEntry>();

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

function touch(spaceId: string) {
  const existing = entries.get(spaceId);
  const entry = existing ?? { spaceId, lastUsedAt: Date.now(), idleTimer: null };
  entry.lastUsedAt = Date.now();
  if (!existing) entries.set(spaceId, entry);
  scheduleIdleEviction(entry);
  return entry;
}

/** What the pooled connection was opened for; a Space rebound since must not reuse it. */
const bindingKey = (sandbox: Awaited<ReturnType<typeof getSpaceSandboxBySpaceId>>) =>
  `${sandbox?.machineId ?? ""}\0${sandbox?.machineRoot ?? ""}`;

async function ensureConnection(spaceId: string): Promise<SandboxConnection> {
  // Read the binding on every reuse: another API instance may have rebound the Space.
  const sandbox = await getSpaceSandboxBySpaceId(spaceId);
  const key = bindingKey(sandbox);
  const existing = getSandboxClientConnection(spaceId);
  const pooled = entries.get(spaceId)?.bindingKey;
  if (existing && (pooled === key || pooled === undefined)) {
    const entry = touch(spaceId);
    entry.bindingKey = key;
    return existing;
  }
  if (existing) disconnectEntry(spaceId, "The Space was bound to another folder or machine");
  const entry = touch(spaceId);
  entry.bindingKey = key;
  const connectionOptions = await resolveConnectionOptions(spaceId, sandbox);
  await startSandboxWsClient({
    spaceId,
    ...connectionOptions,
    identity: API_IDENTITY,
    hooks: { onRefreshConnection: () => resolveConnectionOptions(spaceId) },
  });
  try {
    return await waitForSandboxConnection(spaceId, CONNECT_TIMEOUT_MS);
  } catch (error) {
    throw new SandboxOfflineError(spaceId, error);
  }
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
    return await connection.request(method, params, {
      spaceId,
      sandboxId: connection.sandboxId,
      onEvent: options?.onEvent,
    });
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
