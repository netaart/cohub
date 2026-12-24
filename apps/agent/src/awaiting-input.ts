import { publishAwaitingInput } from "@cohub/core/asks";
import { db } from "./db.js";
import { logger } from "./logger.js";
import { publishRealtimeEnvelope, redis } from "./redis.js";

export const publishSessionAwaitingInput = (sessionId: string) =>
  publishAwaitingInput({
    db: db as unknown as Parameters<typeof publishAwaitingInput>[0]["db"],
    redis,
    publish: ({ domain, type, spaceId, sessionId: id, payload, rooms }) => publishRealtimeEnvelope({ domain, type, spaceId, sessionId: id, payload: payload as unknown as Record<string, unknown>, rooms }),
  }, sessionId).catch((error: unknown) => logger.warn("[Ask] failed to publish awaiting input", { sessionId, error }));
