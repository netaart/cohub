import { formatCommandEndedMessage } from "@cohub/core/commands";
import type { AgentRunCommandJobResult } from "@cohub/infra/agent-queue";
import { createLogger } from "@cohub/infra/logging";
import { userProfiles } from "@cohub/db";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { runCommand, type TaskRun } from "./machine-run-records.js";
import { hasPermission } from "./permissions.js";
import { submitSessionPrompt } from "./session-prompts.js";

const logger = createLogger({ serviceName: "cohub-api" });

const WAKE_SOURCE = "background_bash_task";

/** Tell the Chat a run was left running in that it ended, as it is told of its own background commands. */
export async function wakeChat(run: TaskRun): Promise<void> {
  const data = run.payload.data ?? {};
  const notify = data.notify as { kind?: unknown; sessionId?: unknown } | undefined;
  if (notify?.kind !== "session_prompt" || typeof notify.sessionId !== "string" || !run.spaceId || !run.userUuid) return;
  // The run outlived its request: wake the Chat only while its user may still prompt in it.
  const [profile] = await db.select({ deactivatedAt: userProfiles.deactivatedAt }).from(userProfiles).where(eq(userProfiles.userUuid, run.userUuid)).limit(1);
  if (profile?.deactivatedAt) return;
  if (!(await hasPermission({ uuid: run.userUuid }, "session.prompt.fullaccess", { spaceId: run.spaceId, sessionId: notify.sessionId }))) return;
  const result = run.result as AgentRunCommandJobResult;
  const machine = (data.machine as { name?: unknown } | undefined)?.name;
  await submitSessionPrompt({
    spaceId: run.spaceId,
    sessionId: notify.sessionId,
    userId: run.userUuid,
    clientMessageId: `machine-run:${run.id}:completion`,
    content: [{
      type: "text",
      text: formatCommandEndedMessage({
        subject: typeof machine === "string" ? `Command on ${machine}` : "Command on a machine",
        command: runCommand(run),
        exitCode: result.exitCode,
        output: result.output,
        truncated: result.truncated,
        termination: result.termination,
      }),
    }],
    source: WAKE_SOURCE,
    intent: "steer",
    ...(run.turnId ? { requestSource: { spaceId: run.spaceId, sessionId: notify.sessionId, turnId: run.turnId } } : {}),
    context: { kind: "background_bash_task", taskRunId: run.id },
    accessMode: "full_access",
  }).catch((error) => logger.warn("[Machines] failed to tell the Chat a run ended", { taskRunId: run.id, error }));
}
