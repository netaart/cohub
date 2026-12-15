import { loadSkillsFromDirectory, type SkillDirectoryReader } from "@cohub/infra/config-runtime/skills";
import type { SpaceModListItem } from "@cohub/core/space-mods";
import { parseRuntimeRegistration, runtimeRegistrationKey } from "@cohub/protocol/runtime";
import type { RpcMethod, RpcRequestMap } from "@cohub/protocol/sandbox";
import { SandboxRpcError, type SandboxConnection } from "@cohub/sandbox-client";
import { logger } from "../logger.js";
import { SANDBOX_WORKSPACE_PATH, SANDBOX_WORKSPACE_SKILLS_PATH } from "../runtime/paths.js";
import { PROJECT_PROMPT_FILES, type LocalPromptWorkspace } from "../runtime/system-prompt-builder.js";
import { redis } from "../redis.js";
import { awaitPreparation } from "../turn-preparation.js";
import { localMountSources, syncLocalMounts, type RpcCall } from "./local-mounts.js";
import { ensureSandboxConnection } from "../sandbox-pool.js";
import { tracedRpc } from "./tools.js";

const CONNECT_TIMEOUT_MS = 8_000;
const PREPARE_TIMEOUT_MS = 20_000;

const isNotFound = (error: unknown) => error instanceof SandboxRpcError && error.rpcErrorCode === "NOT_FOUND";

/** The Space owner's user skills are copied only onto the owner's own machine. */
async function isOwnersRuntime(spaceId: string, ownerUserId: string | null) {
  if (!ownerUserId) return false;
  const raw = await redis.get(runtimeRegistrationKey(spaceId)).catch(() => null);
  return Boolean(raw && parseRuntimeRegistration(raw)?.ownerUserId === ownerUserId);
}

type LocalPreparation = {
  spaceId: string;
  sessionId: string;
  ownerUserId: string | null;
  spaceMods: SpaceModListItem[];
  reusableKey?: string;
  signal: AbortSignal;
};

async function loadConnectedWorkspace(input: LocalPreparation, connection: SandboxConnection, disconnected: AbortController) {
  const { signal, spaceId } = input;
  const ownersRuntime = await isOwnersRuntime(spaceId, input.ownerUserId);
  signal.throwIfAborted();
  const rpc: RpcCall = async <M extends RpcMethod>(method: M, params: RpcRequestMap[M]["params"]) => {
    signal.throwIfAborted();
    try {
      return await tracedRpc(connection, method, params, { context: input, signal }, false);
    } catch (error) {
      // Optional file readers absorb errors. A transport failure invalidates the entire snapshot.
      if (error instanceof SandboxRpcError && error.transportReason !== undefined) disconnected.abort(error);
      throw error;
    }
  };
  const mounts = await syncLocalMounts({
    rpc, signal, spaceId, capabilities: connection.capabilities,
    sources: localMountSources({ ownerUserId: ownersRuntime ? input.ownerUserId : null, mods: input.spaceMods }),
  }).catch((error: unknown) => {
    signal.throwIfAborted();
    logger.warn(`[LocalWorkspace] Failed to sync mounts spaceId=${spaceId}`, error);
    return null;
  });
  const revisions = mounts ? Object.entries(mounts.revisions).sort(([a], [b]) => a.localeCompare(b)).map((entry) => entry.join("@")).join(",") : "unmounted";
  const key = `local:${connection.connectionId}:${revisions}`;
  const workspace = key === input.reusableKey ? null : await loadLocalPromptWorkspace({ rpc, mounts, spaceId, signal });
  return { key, workspace };
}

export async function prepareLocalWorkspace(input: LocalPreparation) {
  const deadline = AbortSignal.timeout(PREPARE_TIMEOUT_MS);
  let previous: SandboxConnection | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const disconnected = new AbortController();
    const signal = AbortSignal.any([input.signal, deadline, disconnected.signal]);
    const connection = await awaitPreparation(signal, () => ensureSandboxConnection(input.spaceId, { timeoutMs: CONNECT_TIMEOUT_MS, signal }))
      .catch((error: unknown) => {
        input.signal.throwIfAborted();
        logger.warn(`[LocalWorkspace] Local Runtime unreachable spaceId=${input.spaceId}`, error);
        return null;
      });
    if (!connection || connection === previous) break;
    try {
      return await awaitPreparation(signal, () => loadConnectedWorkspace({ ...input, signal }, connection, disconnected));
    } catch (error) {
      input.signal.throwIfAborted();
      if (!signal.aborted) throw error;
      logger.warn(`[LocalWorkspace] Local Runtime preparation interrupted spaceId=${input.spaceId}`, error);
      if (deadline.aborted) break;
      previous = connection;
    }
  }
  return { key: "local:offline", workspace: { hostRoot: null, files: {}, skills: [], mounts: null } };
}

async function loadLocalPromptWorkspace(input: {
  rpc: RpcCall;
  signal: AbortSignal;
  spaceId: string;
  mounts: LocalPromptWorkspace["mounts"];
}): Promise<LocalPromptWorkspace> {
  const { rpc } = input;

  const skillReader: SkillDirectoryReader = {
    async listDirectories(dir) {
      const listing = await rpc("fs.ls", { path: dir }).catch(() => null);
      return listing ? listing.entries.filter((entry) => entry.endsWith("/")).map((entry) => entry.slice(0, -1)) : null;
    },
    async readText(path) {
      try {
        return (await rpc("fs.read", { path })).content;
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
  };
  const readText = async (relativePath: string) => {
    try {
      return (await rpc("fs.read", { path: `${SANDBOX_WORKSPACE_PATH}/${relativePath}` })).content.trim() || undefined;
    } catch (error) {
      if (!input.signal.aborted && !isNotFound(error)) logger.warn(`[LocalWorkspace] failed to read ${relativePath} spaceId=${input.spaceId}`, error);
      return undefined;
    }
  };

  const [hostRoot, texts, skills] = await Promise.all([
    rpc("fs.stat", { path: SANDBOX_WORKSPACE_PATH })
      .then((result) => result.path && result.path !== SANDBOX_WORKSPACE_PATH ? result.path : null)
      .catch(() => null),
    Promise.all(PROJECT_PROMPT_FILES.map(readText)),
    loadSkillsFromDirectory({ dir: SANDBOX_WORKSPACE_SKILLS_PATH, sandboxDir: SANDBOX_WORKSPACE_SKILLS_PATH, scope: "project", reader: skillReader }),
  ]);
  const files: LocalPromptWorkspace["files"] = {};
  PROJECT_PROMPT_FILES.forEach((name, index) => {
    if (texts[index]) files[name] = texts[index];
  });
  return { hostRoot, files, skills: skills.content.skills, mounts: input.mounts };
}
