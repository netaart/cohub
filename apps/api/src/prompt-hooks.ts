import { createServicePromptHooks } from "@cohub/core/hooks";
import { createAgentPromptHookRunner } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import { PROMPT_HOOK_DEFAULT_TIMEOUT_SECS } from "@cohub/protocol";
import { config } from "./config.js";
import { db } from "./db/index.js";
import { loadSpaceHookDefinitionsForApi } from "./space-hooks.js";

const runAgentPromptHook = createAgentPromptHookRunner({ redisUrl: config.bullmqRedisUrl, telemetryServiceName: "cohub-api-prompt-hooks" });

export const promptHooks = createServicePromptHooks({
  db,
  platformConfigRoot: config.platformConfigRoot,
  loadSpaceHooks: async (spaceId) => (await loadSpaceHookDefinitionsForApi(spaceId)).definitions,
  runSpaceHook: ({ definition, ...input }) => runAgentPromptHook({
    ...input,
    hookPath: definition.path,
    run: definition.run ?? "",
    timeoutSecs: definition.timeoutSecs ?? PROMPT_HOOK_DEFAULT_TIMEOUT_SECS,
  }),
  logger: createLogger({ serviceName: "cohub-api" }),
});
