import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { and, eq } from "drizzle-orm";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { claimAskCall } from "@cohub/core/asks";
import { sessionAsks } from "@cohub/db";
import { createLogger } from "@cohub/infra/logging";
import { publishSessionAwaitingInput } from "./awaiting-input.js";
import { db } from "./db.js";
import { redis } from "./redis.js";
import { getCurrentToolExecutionContext, runWithToolExecutionContext } from "./tool-context.js";

const logger = createLogger({ serviceName: "cohub-agent" });
const LOOKUP_DELAYS_MS = [0, 25, 50, 100, 200, 400, 800];

async function claimReturned(askKey: string) {
  try {
    return await claimAskCall(redis, askKey, "returned");
  } catch (error) {
    logger.warn("[Ask] failed to claim a returned tool call; looking its Ask up", { askKey, error });
    return null;
  }
}

async function findSuspendingAsk(turnId: string, askKey: string, delays: readonly number[]) {
  for (const delay of delays) {
    if (delay) await sleep(delay);
    const [ask] = await db.select({ id: sessionAsks.id }).from(sessionAsks)
      .where(and(eq(sessionAsks.turnId, turnId), eq(sessionAsks.toolCallId, askKey), eq(sessionAsks.continuation, "suspend")))
      .limit(1);
    if (ask) return ask;
  }
  return null;
}

async function cancelSuspendingAsk(turnId: string, askKey: string) {
  try {
    const cancelled = await db.update(sessionAsks)
      .set({ status: "cancelled", cancelReason: "stopped", cancelledBy: null, updatedAt: new Date() })
      .where(and(
        eq(sessionAsks.turnId, turnId),
        eq(sessionAsks.toolCallId, askKey),
        eq(sessionAsks.continuation, "suspend"),
        eq(sessionAsks.status, "pending"),
      ))
      .returning({ id: sessionAsks.id });
    return cancelled.length;
  } catch (error) {
    logger.warn("[Ask] failed to cancel the Ask of a failed tool call", { turnId, askKey, error });
    return 0;
  }
}

export function withAskSuspension<T extends AgentTool>(tool: T): T {
  const execute: AgentTool["execute"] = async (toolCallId, params, signal, onUpdate) => {
    const context = getCurrentToolExecutionContext();
    const turnId = context?.turnId;
    if (!context || !turnId || context.detached) return tool.execute(toolCallId, params, signal, onUpdate);
    const askKey = randomUUID();
    const result = await runWithToolExecutionContext({ ...context, askKey }, () => tool.execute(toolCallId, params, signal, onUpdate))
      .catch(async (error: unknown) => {
        const claim = await claimReturned(askKey);
        if (claim !== "returned" && await cancelSuspendingAsk(turnId, askKey)) void publishSessionAwaitingInput(context.sessionId);
        throw error;
      });
    const claim = await claimReturned(askKey);
    if (claim === "returned" || signal?.aborted) return result;
    const ask = await findSuspendingAsk(turnId, askKey, claim === "ask" ? LOOKUP_DELAYS_MS : [0]);
    if (!ask && claim === "ask") logger.warn("[Ask] a tool call was claimed by an Ask that never appeared", { turnId, askKey });
    return ask ? { ...result, suspend: true, details: { ...(result.details as object | undefined), askId: ask.id } } : result;
  };
  return { ...tool, execute } as T;
}
