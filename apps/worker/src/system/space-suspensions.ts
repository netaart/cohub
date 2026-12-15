import { requestAgentTurnAbort } from "@cohub/core/sessions";
import { sessionTurnIsActive, sessionTurns, spaceSandboxes, spaces } from "@cohub/db";
import { createSandboxLifecycleController } from "@cohub/sandbox-controller";
import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { db } from "../db.js";
import { redisCommandClient } from "../redis.js";
import { registerSystemJob } from "./registry.js";
import { sandboxInfra } from "./sandbox-infra.js";

export const SPACE_SUSPENSION_JOB = "space.enforce_suspensions";
const controller = createSandboxLifecycleController({ db, redis: redisCommandClient, infra: sandboxInfra });

// Reconcile from the partial index, including after a restart or a missed SQL update.
registerSystemJob(SPACE_SUSPENSION_JOB, async () => {
  const ids = await db.select({ id: spaces.id }).from(spaces).where(isNotNull(spaces.suspendedAt)).limit(1);
  if (!ids.length) return { turns: 0, sandboxes: 0 };
  const suspended = db.select({ id: spaces.id }).from(spaces).where(isNotNull(spaces.suspendedAt));
  const turns = and(inArray(sessionTurns.spaceId, suspended), sessionTurnIsActive(sessionTurns.status), eq(sessionTurns.executionKind, "agent"));
  await db.update(sessionTurns).set({ status: "cancelled", stopReason: "space_suspended", completedAt: new Date(), updatedAt: new Date() })
    .where(and(turns, eq(sessionTurns.status, "queued")));
  const [running, sandboxes] = await Promise.all([
    db.select({ spaceId: sessionTurns.spaceId, sessionId: sessionTurns.sessionId, turnId: sessionTurns.id })
      .from(sessionTurns).where(and(turns, inArray(sessionTurns.status, ["running", "abort_requested"]))),
    db.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes).where(and(
      inArray(spaceSandboxes.spaceId, suspended), eq(spaceSandboxes.provider, "cloud"),
      notInArray(spaceSandboxes.status, ["stopped", "terminated"]),
    )),
  ]);
  await Promise.all([
    ...running.map((turn) => turn.spaceId && requestAgentTurnAbort(redisCommandClient, {
      ...turn, spaceId: turn.spaceId, reason: "abort", actorUserId: null,
    })),
    ...sandboxes.map(({ spaceId }) => controller.stopSandbox({ spaceId, reason: "suspended" })),
  ]);
  return { turns: running.length, sandboxes: sandboxes.length };
});
