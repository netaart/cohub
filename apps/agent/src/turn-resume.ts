import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { ASK_NOT_RUN_TEXT, formatAskOutcome, type Ask } from "@cohub/protocol";
import type { TurnSuspension } from "@cohub/protocol/model";
import type { SessionHandle } from "./session-handle.js";
import { buildStreamMessageId, resetStreamState } from "./session-stream.js";
import { applyAssistantMessageEvent, applyToolExecutionEnd } from "./stream/assistant-stream-state.js";

export type AskOutcome = Pick<Ask, "status" | "cancelReason" | "questions" | "answers" | "subject" | "title" | "state">;

const GENERATION_REPLAY_LIMIT = 3;

export type TurnResume = {
  suspension: TurnSuspension;
  ask: AskOutcome;
  steeredByTurnId: string | null;
};

type ToolCallBlock = { type: "toolCall"; id: string; name: string; arguments?: Record<string, unknown> };
type ToolResult = Extract<AgentMessage, { role: "toolResult" }>;

function openBatch(messages: AgentMessage[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role === "assistant") {
      const calls = (message.content as Array<{ type: string }>).filter((block): block is ToolCallBlock => block.type === "toolCall");
      return { assistant: message, calls, results: messages.slice(index + 1) as ToolResult[] };
    }
    if (message?.role !== "toolResult") return null;
  }
  return null;
}

const toolResult = (call: ToolCallBlock, text: string, isError: boolean): ToolResult => ({
  role: "toolResult", toolCallId: call.id, toolName: call.name, content: [{ type: "text", text }], isError, timestamp: Date.now(),
});

function appendToolResults(handle: SessionHandle, results: ToolResult[]) {
  for (const result of results) {
    handle.sessionManager.appendMessage(result as never);
    handle.session.agent.state.messages.push(result);
  }
}

export function closeOpenCalls(handle: SessionHandle, text: string) {
  const batch = openBatch(handle.session.agent.state.messages);
  if (!batch) return;
  const done = new Set(batch.results.map((result) => result.toolCallId));
  appendToolResults(handle, batch.calls.filter((call) => !done.has(call.id)).map((call) => toolResult(call, text, true)));
}

export function beginTurnResume(handle: SessionHandle, resume: TurnResume, context: { userMessageId: string | null; userMeta: Record<string, unknown> | null }): "continue" | "end" {
  const { suspension, ask } = resume;
  const batch = openBatch(handle.session.agent.state.messages);
  const call = batch?.calls.find((item) => item.id === suspension.toolCallId);
  if (!batch || !call || batch.results.some((result) => result.toolCallId === call.id)) {
    throw new Error(`Suspended call ${suspension.toolCallId} is not open in the session context`);
  }

  const ordinal = suspension.ordinal;
  handle.currentAssistantMessageOrdinal = ordinal;
  handle.currentStreamMessageId = buildStreamMessageId(handle, ordinal);
  const now = new Date().toISOString();
  handle.activeAssistantContext = {
    turnId: handle.currentTurnId ?? null,
    turnSeq: handle.currentTurnSeq ?? null,
    userMessageId: context.userMessageId,
    userMeta: context.userMeta,
    assistantOrdinal: ordinal,
    streamMessageId: handle.currentStreamMessageId,
    patchSeq: 0,
    streamStartedAt: now,
    startedAt: now,
    replaceMessageId: suspension.messageId,
  };

  if (!replaysGeneration(call, ask, suspension)) {
    const outcome = [suspension.output, formatAskOutcome(ask)].filter(Boolean).join("\n\n");
    appendToolResults(handle, [toolResult(call, outcome, false)]);
    if (ask.status !== "answered" || ask.subject?.kind === "generation") closeOpenCalls(handle, ASK_NOT_RUN_TEXT);
  }

  resetStreamState(handle);
  seedStreamState(handle, batch.assistant, openBatch(handle.session.agent.state.messages)?.results ?? []);
  return ask.status === "cancelled" ? "end" : "continue";
}

function replaysGeneration(call: ToolCallBlock, ask: AskOutcome, suspension: TurnSuspension) {
  if (ask.status !== "answered" || ask.subject?.kind !== "generation" || !ask.answers) return false;
  if ((suspension.replays ?? 0) >= GENERATION_REPLAY_LIMIT) return false;
  if (Object.values(ask.answers).some((answer) => answer.type === "text" || Boolean(answer.text?.trim()))) return false;
  return call.name === "bash" && typeof call.arguments?.command === "string" && isLoneGenerateCommand(call.arguments.command);
}

function isLoneGenerateCommand(command: string) {
  const text = command.trim();
  if (!/^cohub\s+generate(\s|$)/.test(text)) return false;
  let quote: "'" | "\"" | null = null;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (quote === "'") {
      if (char === "'") quote = null;
    } else if (char === "\\") {
      index++;
    } else if (quote === "\"") {
      if (char === "\"") quote = null;
      else if (char === "$" || char === "`") return false;
    } else if (char === "'" || char === "\"") {
      quote = char;
    } else if (";&|<>()`$\n\r".includes(char)) {
      return false;
    }
  }
  return quote === null;
}

function seedStreamState(handle: SessionHandle, assistant: AgentMessage, results: ToolResult[]) {
  let state = handle.streamState.assistantState;
  const content = (assistant as { content: Array<Record<string, unknown>> }).content;
  content.forEach((block, contentIndex) => {
    if (block.type === "text") state = applyAssistantMessageEvent(state, { type: "text_end", contentIndex, content: String(block.text ?? "") } as never);
    else if (block.type === "thinking") state = applyAssistantMessageEvent(state, { type: "thinking_end", contentIndex, content: String(block.thinking ?? ""), partial: assistant } as never);
    else if (block.type === "toolCall") state = applyAssistantMessageEvent(state, { type: "toolcall_end", contentIndex, toolCall: block } as never);
  });
  for (const result of results) {
    const text = result.content.map((block) => block.type === "text" ? block.text : "").join("\n");
    state = applyToolExecutionEnd(state, { toolCallId: result.toolCallId, content: text, isError: result.isError });
  }
  handle.streamState.assistantState = state;
  handle.streamState.assistantContext = handle.activeAssistantContext;
  handle.streamState.dirty = true;
}
