import { AGENT_TURN_JOB_NAME, type AgentTurnJobData, agentWakeupOptions, createAgentTurnsQueue } from "@cohub/infra/agent-queue";
import { injectTrace } from "@cohub/infra/tracing/propagator";
import { createLocalHarnessValidator, createSessionServices } from "@cohub/core/sessions";
import { parseRuntimeRegistration, runtimeRegistrationKey } from "@cohub/protocol";
import { assignSessionParticipantSystemLabels } from "@cohub/core/labels/session-user";
import { db } from "./db.js";
import { resolvePromptModelCredential } from "./models.js";
import { redisCommandClient } from "./redis.js";
import { config } from "./config.js";
import type { PromptTemplateService } from "./prompt-templates.js";
import type { SkillService } from "./skills.js";
import { dispatchLabelAssignmentsUpdated } from "./label-events.js";
import { enqueueReferences } from "./reference-index-queue.js";
import { dispatchTurnCreated, dispatchTurnUpdated, scheduleSessionSnapshot } from "./realtime-events.js";
import { promptHooks } from "./prompt-hooks.js";
import { spaceWalletBilling } from "./space-wallet-billing.js";
import { onTurnSettled, onTurnWritten } from "./turn-settled.js";
import { askService } from "./asks.js";

const billingUsageGate = spaceWalletBilling.gate;
const agentTurnQueue = createAgentTurnsQueue<AgentTurnJobData>(config.bullmqRedisUrl, "cohub-worker-agent-turns");

export async function wakeAgentSession(spaceId: string, sessionId: string, reason: "generation_complete" | "generation_failed" | "ask" = "generation_complete") {
  await agentTurnQueue.add(AGENT_TURN_JOB_NAME, { spaceId, sessionId, reason }, agentWakeupOptions(sessionId));
}

export function getSessionDomainServices(input: {
  promptTemplateService: PromptTemplateService;
  skillService?: SkillService;
}) {
  return createSessionServices({
    db,
    enqueueReferences,
    redis: redisCommandClient,
    promptTemplateService: input.promptTemplateService,
    skillService: input.skillService,
    billingUsageGate,
    promptHooks,
    resolvePromptModelCredential,
    validateLocalHarness: createLocalHarnessValidator(async (spaceId) => {
      const raw = await redisCommandClient.get(runtimeRegistrationKey(spaceId));
      return raw ? parseRuntimeRegistration(raw) : null;
    }),
    holdPrompt: (hold) => askService.hold(hold),
    injectTrace,
    getRequestId: () => null,
    onSessionTurnCreated: dispatchTurnCreated,
    onSessionTurnUpdated: dispatchTurnUpdated,
    onSessionTurnSettled: onTurnSettled,
    onUserMentionWritten: onTurnWritten,
    onSessionParticipantsUpdated: async ({ spaceId, sessionId, userUuids }) => {
      const affectedLabelIds = await assignSessionParticipantSystemLabels({ db, spaceId, sessionId, userUuids });
      if (affectedLabelIds.length === 0) return;
      await dispatchLabelAssignmentsUpdated({
        spaceId,
        resourceType: "session",
        resourceRef: sessionId,
        sessionId,
        affectedLabelIds,
      });
    },
    onSessionHumanJoined: async ({ spaceId, sessionId, affectedLabelIds }) => {
      void scheduleSessionSnapshot(sessionId);
      if (affectedLabelIds.length === 0) return;
      await dispatchLabelAssignmentsUpdated({ spaceId, resourceType: "session", resourceRef: sessionId, sessionId, affectedLabelIds });
    },
    onSessionUnarchived: async ({ spaceId, sessionId, labelId }) => {
      void scheduleSessionSnapshot(sessionId);
      await dispatchLabelAssignmentsUpdated({ spaceId, resourceType: "session", resourceRef: sessionId, sessionId, affectedLabelIds: [labelId] });
    },
    agentTurnQueue: {
      enqueue: ({ jobId, ...data }) => agentTurnQueue.add(AGENT_TURN_JOB_NAME, data, agentWakeupOptions(data.sessionId, { jobId })),
    },
    logger: console,
  });
}
