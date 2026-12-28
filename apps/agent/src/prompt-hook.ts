import { randomUUID } from "node:crypto";
import type { Job } from "bullmq";
import { ASK_CHANGE_EXECUTION_SOURCE, PROMPT_HOOK_EXECUTION_SOURCE } from "@cohub/protocol";
import { hookAttributionId } from "@cohub/protocol/model-usage";
import { getAgentTracer, wrapToolCall } from "@cohub/infra/tracing/agent";
import { createAgentExecutionToken } from "./execution-grants.js";
import { logger } from "./logger.js";
import type { AgentPromptHookJobData, AgentPromptHookJobResult } from "./queue.js";
import { createSecretRedactor } from "./runtime/secret-redactor.js";
import { loadSpaceEnvSnapshot } from "./runtime/space-env.js";
import { SANDBOX_WORKSPACE_PATH } from "./runtime/paths.js";
import { ensureSandboxConnection } from "./sandbox-pool.js";
import { tracedRpc } from "./sandbox/tools.js";
import { runWithToolExecutionContext } from "./tool-context.js";
import { buildPromptHookCommand, encodePromptHookInput } from "./prompt-hook-command.js";

const tracer = getAgentTracer();
const OUTPUT_MAX_BYTES = 1024 * 1024;
const STDERR_MAX_BYTES = 64 * 1024;

export async function processPromptHookJob(job: Job<AgentPromptHookJobData>): Promise<AgentPromptHookJobResult> {
  const data = job.data;
  const toolCallId = `prompt_hook_${randomUUID()}`;
  const chunks = encodePromptHookInput(data.input);

  return runWithToolExecutionContext({
    spaceId: data.spaceId,
    sessionId: data.sessionId,
    actorUserId: data.ownerUserId,
    llmRound: 0,
    toolCallId,
  }, () => wrapToolCall(tracer, {
    toolName: "prompt_hook",
    input: { hookPath: data.hookPath, taskRunId: data.taskRunId },
    spaceId: data.spaceId,
    sessionId: data.sessionId,
    llmRound: 0,
    toolCallId,
  }, async () => {
    const [executionToken, spaceEnv, connection] = await Promise.all([
      createAgentExecutionToken({
        actorUserId: data.ownerUserId,
        taskRunId: data.taskRunId,
        spaceId: data.spaceId,
        sessionId: data.sessionId,
        turnId: null,
        source: data.draft ? ASK_CHANGE_EXECUTION_SOURCE : PROMPT_HOOK_EXECUTION_SOURCE,
        attribution: { kind: "hook", id: hookAttributionId(data.spaceId, data.hookPath) },
      }),
      loadSpaceEnvSnapshot(data.spaceId),
      ensureSandboxConnection(data.spaceId),
    ]);
    const stdout: string[] = [];
    const stderr: string[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let error: string | undefined;
    const { redact } = createSecretRedactor({ secrets: spaceEnv.secrets, token: executionToken });
    const result = await tracedRpc(connection, "process.start", {
      command: buildPromptHookCommand(data.run, Object.keys(chunks).length),
      cwd: SANDBOX_WORKSPACE_PATH,
      timeoutSecs: data.timeoutSecs,
      env: {
        ...spaceEnv.values,
        ...data.env,
        COHUB_HARNESS: "cohub",
        COHUB_SPACE_ID: data.spaceId,
        COHUB_SESSION_ID: data.sessionId,
        COHUB_USER_UUID: data.ownerUserId,
        COHUB_EXECUTION_TOKEN: executionToken,
        ...chunks,
      },
    }, {
      onEvent(event) {
        if (event.type === "stdout") {
          stdoutBytes += Buffer.byteLength(event.chunk);
          if (stdoutBytes > OUTPUT_MAX_BYTES) error ??= `output exceeds ${OUTPUT_MAX_BYTES} bytes`;
          else stdout.push(event.chunk);
        } else if (event.type === "stderr" && stderrBytes < STDERR_MAX_BYTES) {
          stderrBytes += Buffer.byteLength(event.chunk);
          stderr.push(event.chunk);
        } else if (event.type === "exit" && event.termination?.reason === "timed_out") {
          error ??= `timed out after ${data.timeoutSecs}s`;
        }
      },
    }, false);
    if (result.termination?.reason === "timed_out") error ??= `timed out after ${data.timeoutSecs}s`;
    if (result.termination?.outputTruncated) error ??= "sandbox truncated the hook output";
    const exitCode = typeof result.exitCode === "number" ? result.exitCode : null;
    logger.info("[PromptHook] finished", { spaceId: data.spaceId, hookPath: data.hookPath, taskRunId: data.taskRunId, exitCode, error });
    return {
      exitCode,
      stdout: redact(stdout.join("")),
      stderr: redact(stderr.join("")),
      ...(error ? { error } : {}),
    };
  }).catch((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    logger.warn("[PromptHook] failed", { spaceId: data.spaceId, hookPath: data.hookPath, taskRunId: data.taskRunId, error: message });
    return { exitCode: null, stdout: "", stderr: "", error: `sandbox unavailable: ${message}` };
  }));
}
