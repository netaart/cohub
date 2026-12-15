import {
  deliverDesktopReply,
  desktopReplyDueIn,
  readCurrentDesktopCommand,
  type DesktopCommandStoreClient,
} from "@cohub/core/desktop-commands";
import { createDrizzlePermissionStore } from "@cohub/core/permissions";
import { createLogger } from "@cohub/infra/logging";
import { DESKTOP_COMMAND_REPLY_JOB, type DesktopCommandReplyJobData } from "@cohub/protocol/desktop-command";
import { DelayedError, type Job } from "bullmq";
import { db } from "../../../db.js";
import { getPromptTemplateService } from "../../../prompt-templates.js";
import { redisCommandClient } from "../../../redis.js";
import { getSessionDomainServices } from "../../../session-services.js";
import { getSkillService } from "../../../skills.js";
import { registerSystemJob } from "../../registry.js";

const logger = createLogger({ serviceName: "cohub-worker" });
const services = getSessionDomainServices({ promptTemplateService: getPromptTemplateService(), skillService: getSkillService() });
const permissions = createDrizzlePermissionStore(db);
const store = redisCommandClient as unknown as DesktopCommandStoreClient;

registerSystemJob(DESKTOP_COMMAND_REPLY_JOB, async (job: Job) => {
  const { commandId } = job.data as DesktopCommandReplyJobData;
  const record = await readCurrentDesktopCommand(store, commandId);
  if (!record?.reply) return { commandId, outcome: "skipped" };
  const dueIn = desktopReplyDueIn(record);
  if (dueIn > 0) {
    if (!job.token) throw new Error(`desktop reply job missing token commandId=${commandId}`);
    await job.moveToDelayed(Date.now() + dueIn, job.token);
    throw new DelayedError();
  }
  const resumed = await deliverDesktopReply({ db, services, permissions, logger }, record);
  return { commandId, outcome: resumed?.mode ?? "undeliverable" };
});
