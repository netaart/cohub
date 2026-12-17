import { publishAwaitingInput } from "@cohub/core/asks";
import { dispatchRealtimeEvent } from "./channels.js";
import { db } from "./db/index.js";
import { redisBestEffortCommandClient } from "./redis.js";

export const publishSessionAwaitingInput = (sessionId: string) =>
  publishAwaitingInput({ db, redis: redisBestEffortCommandClient, publish: dispatchRealtimeEvent }, sessionId);
