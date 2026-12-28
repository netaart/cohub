import { createServicePromptHooks, loadSpaceHookDefinitions, readHookPreferenceFile } from "@cohub/core/hooks";
import { createAgentPromptHookRunner } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import { PROMPT_HOOK_DEFAULT_TIMEOUT_SECS } from "@cohub/protocol";
import { config } from "./config.js";
import { db } from "./db.js";
import { getSpaceWorkspaceDir } from "./git.js";
import { redisCommandClient } from "./redis.js";

const runAgentPromptHook = createAgentPromptHookRunner({ redisUrl: config.bullmqRedisUrl, telemetryServiceName: "cohub-worker-prompt-hooks" });

export const promptHooks = createServicePromptHooks({
  db,
  checkpointCacheRoot: config.checkpointCacheRoot,
  readSpacePreferences: (spaceId) => readHookPreferenceFile(getSpaceWorkspaceDir(spaceId)),
  platformConfigRoot: config.platformConfigRoot,
  loadSpaceHooks: async (spaceId) => (await loadSpaceHookDefinitions({
    spaceId,
    workspaceDir: getSpaceWorkspaceDir(spaceId),
    redis: redisCommandClient,
  })).definitions,
  runSpaceHook: ({ definition, ...input }) => runAgentPromptHook({
    ...input,
    hookPath: definition.path,
    run: definition.run ?? "",
    timeoutSecs: definition.timeoutSecs ?? PROMPT_HOOK_DEFAULT_TIMEOUT_SECS,
  }),
  logger: createLogger({ serviceName: "cohub-worker" }),
});
