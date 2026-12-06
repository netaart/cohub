import { createExecutionGrantService } from "@cohub/core/security";
import type { UsageAttribution } from "@cohub/protocol/model-usage";
import { env } from "./env.js";

const service = createExecutionGrantService({ signingKey: env.APP_ENCRYPTION_KEY });

export async function createAgentExecutionToken(input: {
  actorUserId: string;
  viewerUserId?: string | null;
  appId?: string | null;
  appVersionId?: string | null;
  action?: string | null;
  taskRunId?: string | null;
  spaceId: string;
  sessionId: string | null;
  turnId: string | null;
  source: string;
  scopes?: string[];
  attribution?: UsageAttribution | null;
}) {
  const grant = await service.createExecutionGrant({
    actorUserId: input.actorUserId,
    viewerUserId: input.viewerUserId,
    appId: input.appId,
    appVersionId: input.appVersionId,
    action: input.action,
    taskRunId: input.taskRunId,
    spaceId: input.spaceId,
    sessionId: input.sessionId,
    turnId: input.turnId,
    source: input.source,
    scopes: input.scopes,
    attribution: input.attribution,
  });
  return grant.token;
}
