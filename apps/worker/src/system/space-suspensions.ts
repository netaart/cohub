import { staleModSandboxes } from "@cohub/core/space-mods";
import { requestAgentTurnAbort } from "@cohub/core/sessions";
import { sessionTurnIsActive, sessionTurns, spaceSandboxes, spaces, taskRuns } from "@cohub/db";
import { releaseSuspendedGeneration } from "../generation-billing.js";
import { createSandboxLifecycleController } from "@cohub/sandbox-controller";
import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { db } from "../db.js";
import { redisCommandClient } from "../redis.js";
import { registerSystemJob } from "./registry.js";
import { refreshSandboxMods, sandboxInfra } from "./sandbox-infra.js";

export const SPACE_SUSPENSION_JOB = "space.enforce_suspensions";
const controller = createSandboxLifecycleController({ db, redis: redisCommandClient, infra: sandboxInfra });

async function enforceSuspensions() {
  const ids = await db.select({ id: spaces.id }).from(spaces).where(isNotNull(spaces.suspendedAt)).limit(1);
  if (!ids.length) return { turns: 0, sandboxes: 0 };
  const suspended = db.select({ id: spaces.id }).from(spaces).where(isNotNull(spaces.suspendedAt));
  const turns = and(inArray(sessionTurns.spaceId, suspended), sessionTurnIsActive(sessionTurns.status));
  const cancelled = await db.update(sessionTurns).set({ status: "cancelled", stopReason: "space_suspended", completedAt: new Date(), updatedAt: new Date() })
    .where(and(turns, eq(sessionTurns.status, "queued"))).returning({ id: sessionTurns.id, kind: sessionTurns.executionKind });
  const generations = cancelled.filter((turn) => turn.kind === "direct_generation").map((turn) => turn.id);
  const [running, sandboxes, tasks] = await Promise.all([
    db.select({ spaceId: sessionTurns.spaceId, sessionId: sessionTurns.sessionId, turnId: sessionTurns.id })
      .from(sessionTurns).where(and(turns, eq(sessionTurns.executionKind, "agent"), inArray(sessionTurns.status, ["running", "abort_requested"]))),
    db.select({ spaceId: spaceSandboxes.spaceId }).from(spaceSandboxes).where(and(
      inArray(spaceSandboxes.spaceId, suspended), eq(spaceSandboxes.provider, "cloud"),
      notInArray(spaceSandboxes.status, ["stopped", "terminated"]),
    )),
    generations.length ? db.select({ id: taskRuns.id, payload: taskRuns.payload }).from(taskRuns)
      .where(inArray(taskRuns.turnId, generations)) : [],
  ]);
  await Promise.all([
    ...tasks.map((task) => releaseSuspendedGeneration(task.id, task.payload)),
    ...running.map((turn) => turn.spaceId && requestAgentTurnAbort(redisCommandClient, {
      ...turn, spaceId: turn.spaceId, reason: "abort", actorUserId: null,
    })),
    ...sandboxes.map(({ spaceId }) => controller.stopSandbox({ spaceId, reason: "suspended" })),
  ]);
  return { turns: running.length, sandboxes: sandboxes.length };
}

registerSystemJob(SPACE_SUSPENSION_JOB, async () => {
  const [result, refreshed] = await Promise.all([
    enforceSuspensions(),
    staleModSandboxes(db).then((rows) => Promise.all(rows.map(({ spaceId }) => refreshSandboxMods(spaceId)))),
  ]);
  return { ...result, refreshed: refreshed.length };
});
