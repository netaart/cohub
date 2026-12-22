import { and, eq } from "drizzle-orm";
import { sessionTurns, spaceSessions } from "@cohub/db";
import { AskError } from "@cohub/core/asks";
import { resolveHarness, type Ask, type CreateAskInput } from "@cohub/protocol";
import { askService } from "./asks.js";
import { runtimeOwner, turnAnswerer } from "./caller-turn.js";
import { db } from "./db/index.js";

/** A running local Turn asks the person who sent it; its Harness waits in place for the answer. */
export async function openRuntimeAsk(spaceId: string, ownerUserId: string, event: { sessionId: string; turnId: string; toolCallId: string; ask: CreateAskInput }): Promise<{ ask: Ask }> {
  const [turn] = await db.select({ status: sessionTurns.status, meta: sessionTurns.meta, userUuid: sessionTurns.userUuid }).from(sessionTurns)
    .innerJoin(spaceSessions, eq(spaceSessions.id, sessionTurns.sessionId))
    .where(and(eq(sessionTurns.id, event.turnId), eq(sessionTurns.sessionId, event.sessionId), eq(spaceSessions.spaceId, spaceId)))
    .limit(1);
  if (turn?.status !== "running") throw new AskError("Turn is not running", 409, "turn_not_running");
  if (resolveHarness(turn.meta) === "cohub" || runtimeOwner(turn) !== ownerUserId) throw new AskError("This Runtime does not run that Turn", 403, "turn_not_local");
  const answererId = turnAnswerer(turn);
  if (!answererId) throw new AskError("Nobody can answer here; ask in your reply instead", 422, "ask_unanswerable");
  const ask = await askService.create({
    ...event.ask,
    spaceId,
    sessionId: event.sessionId,
    userId: ownerUserId,
    turnId: event.turnId,
    toolCallId: event.toolCallId,
    live: { answererId },
    requestSource: null,
    initiator: "agent",
  });
  return { ask };
}
