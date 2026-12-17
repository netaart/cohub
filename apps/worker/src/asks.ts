import { createAskService, publishAwaitingInput } from "@cohub/core/asks";
import { createDrizzlePermissionStore } from "@cohub/core/permissions";
import { COHUB_SYSTEM_QUEUE, createBullmqQueue, defaultJobRetention } from "@cohub/infra/bullmq";
import { injectTrace } from "@cohub/infra/tracing/propagator";
import { ASK_SYSTEM_JOBS, NOTIFICATION_SEND_JOB, type AskContinueJobData, type NotificationSendJobData } from "@cohub/protocol";
import { REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import { config } from "./config.js";
import { db } from "./db.js";
import { getPromptTemplateService } from "./prompt-templates.js";
import { redisCommandClient } from "./redis.js";
import { getSessionDomainServices, wakeAgentSession } from "./session-services.js";
import { getSkillService } from "./skills.js";

const queue = createBullmqQueue<AskContinueJobData | NotificationSendJobData>(COHUB_SYSTEM_QUEUE, {
  redisUrl: config.bullmqRedisUrl,
  telemetryServiceName: "cohub-worker-asks",
});

let services: ReturnType<typeof getSessionDomainServices> | null = null;

export const askService = createAskService({
  db,
  services: () => services ??= getSessionDomainServices({ promptTemplateService: getPromptTemplateService(), skillService: getSkillService() }),
  permissions: createDrizzlePermissionStore(db),
  enqueueContinue: (askId) => queue.add(ASK_SYSTEM_JOBS.continue, { askId, trace: injectTrace() }, {
    jobId: `ask-continue-${askId}`,
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    // The id dedupes concurrent requests; a finished job must not block the sweep's retry.
    removeOnComplete: true,
    removeOnFail: true,
  }),
  wakeSession: ({ spaceId, sessionId }) => wakeAgentSession(spaceId, sessionId, "ask"),
  notify: (items) => queue.add(NOTIFICATION_SEND_JOB, { items }, { attempts: 3, backoff: { type: "exponential", delay: 5_000 }, ...defaultJobRetention }),
  onChanged: ({ sessionId }) => publishAwaitingInput({
    db,
    redis: redisCommandClient,
    publish: (event) => redisCommandClient.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify(event)),
  }, sessionId),
});
