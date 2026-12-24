import { createLogger } from "@cohub/infra/logging";
import { dispatchLabelAssignmentsUpdated, dispatchSessionUpdated } from "./realtime-events.js";
import { getSpaceSessionById } from "./space-sessions.js";

const logger = createLogger({ serviceName: "cohub-api" });

export async function publishSessionHumanJoined(input: { spaceId: string; sessionId: string; affectedLabelIds: string[] }) {
  const { spaceId, sessionId, affectedLabelIds } = input;
  const session = await getSpaceSessionById(sessionId).catch(() => null);
  await Promise.all([
    affectedLabelIds.length > 0
      ? dispatchLabelAssignmentsUpdated({ spaceId, resourceType: "session", resourceRef: sessionId, sessionId, affectedLabelIds })
        .catch((error: unknown) => logger.warn("[SessionInitiator] failed to publish label change", { sessionId, error }))
      : undefined,
    session
      ? dispatchSessionUpdated({ session, changed: ["initiator"] })
        .catch((error: unknown) => logger.warn("[SessionInitiator] failed to publish session.updated", { sessionId, error }))
      : undefined,
  ]);
}
