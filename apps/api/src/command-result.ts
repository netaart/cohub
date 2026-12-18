import { buildRunCommandToolContent, RUN_COMMAND_TIMEOUT_SECONDS, type RunCommandTermination } from "@cohub/core/commands";
import { sanitizePostgresJsonValue } from "@cohub/core/content/sanitize";
import type { AgentRunCommandJobResult } from "@cohub/infra/agent-queue";

export type CommandEnd = {
  reason: RunCommandTermination["reason"];
  exitCode: number | null;
  message?: string;
  output: string;
  outputTruncated: boolean;
  finishedAt: string;
};

/** The result a command's Task Run keeps once it ended, as the agent's own commands keep theirs. */
export function commandResult(input: { toolCallId: string; command: string; cwd: string; startedAt: Date }, end: CommandEnd) {
  const termination: RunCommandTermination = {
    reason: end.reason,
    exitCode: end.exitCode,
    ...(end.reason === "timed_out" ? { timeoutSecs: RUN_COMMAND_TIMEOUT_SECONDS } : {}),
    ...(end.message ? { message: end.message } : {}),
    ...(end.outputTruncated ? { outputTruncated: true } : {}),
  };
  const durationMs = Math.max(0, Date.parse(end.finishedAt) - input.startedAt.getTime());
  const content = buildRunCommandToolContent({ ...input, output: end.output, status: "done", exitCode: end.exitCode, termination, durationMs });
  return sanitizePostgresJsonValue({
    ok: true, exitCode: end.exitCode, termination, durationMs, output: end.output, truncated: end.outputTruncated, outputTruncated: end.outputTruncated, content,
  } satisfies AgentRunCommandJobResult);
}
