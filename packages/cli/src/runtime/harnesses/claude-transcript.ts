import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ContentBlock, NativeTurnMessage } from "@neta-art/cohub";
import { record } from "../json-rpc.js";
import { iso, type NativeTranscript, type NativeTranscriptTurn } from "../native/transcript.js";
import { chainBranch, chainedSessionHeader, extendTurn, readChainedLines, startTurn } from "./chained-transcript.js";
import type { SessionHeader } from "./types.js";
import { array, text, toolTiming } from "./process.js";
import { streamContent, streamUsage } from "./stream-json.js";
import { RequestClock } from "./request-clock.js";

const COMMAND = /^<command-name>\s*([^<]*)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const BASH_INPUT = /^<bash-input>([\s\S]*?)<\/bash-input>/;
/** Output of a local command or `!` shell, recorded as a user message but never sent as a prompt. */
const LOCAL_OUTPUT = /^<(?:local-command-(?:stdout|stderr|caveat)|bash-(?:stdout|stderr))>/;
const COMMAND_OUTPUT = /^<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/;
const INTERRUPTED = "[Request interrupted by user";
const TASK_NOTIFICATION = "<task-notification>";
const TASK_ID = /<task-id>([^<]+)<\/task-id>/;
const TOOL_USE_ID = /<tool-use-id>([^<]+)<\/tool-use-id>/;
const SUBAGENT_FILE = /^agent-([\w-]+)\.jsonl$/;
export const CLAUDE_REPLY_ENDED = ["end_turn", "stop_sequence", "max_tokens", "refusal", "aborted", "error"];

const field = (body: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body)?.[1]?.trim() ?? "";

const notified = (content: ContentBlock[]) => {
  const first = content.find((block) => block.type === "text")?.text.trimStart() ?? "";
  if (!first.startsWith(TASK_NOTIFICATION)) return null;
  const summary = field(first, "summary") || (field(first, "status") && `Background task ${field(first, "status")}`);
  const text = [summary, field(first, "event") || field(first, "result")].filter(Boolean).join("\n\n") || first;
  return { taskId: TASK_ID.exec(first)?.[1] ?? "", toolCallId: TOOL_USE_ID.exec(first)?.[1] ?? null, content: [{ type: "text" as const, text }] };
};
const recordedAt = (value: Record<string, unknown>) => Date.parse(text(value.timestamp));
const nonEmpty = (block: ContentBlock) => !(block.type === "text" && !block.text) && !(block.type === "thinking" && !block.thinking);

/** A local `/command` or `!shell` is shown as typed; one that never reached the model is no Turn. */
function prompt(value: unknown): { content: ContentBlock[]; local: "command" | "shell" | null } | null {
  const content = typeof value === "string" ? [{ type: "text" as const, text: value }] : streamContent(value).filter((block) => block.type === "text" || block.type === "image");
  const first = content.find((block) => block.type === "text")?.text.trimStart() ?? "";
  if (LOCAL_OUTPUT.test(first) || first.startsWith(INTERRUPTED)) return null;
  const command = COMMAND.exec(first);
  if (command) return { content: [{ type: "text", text: `${command[1]?.trim() ?? ""} ${COMMAND_ARGS.exec(first)?.[1]?.trim() ?? ""}`.trim() }], local: "command" };
  const bash = BASH_INPUT.exec(first);
  if (bash) return { content: [{ type: "text", text: `!${bash[1] ?? ""}` }], local: "shell" };
  const visible = content.filter(nonEmpty);
  return visible.length ? { content: visible, local: null } : null;
}

function commandReply(value: unknown): NativeTurnMessage | null {
  const first = typeof value === "string" ? value : streamContent(value).find((block) => block.type === "text")?.text ?? "";
  const match = COMMAND_OUTPUT.exec(first.trimStart());
  const output = match?.[2] && stripVTControlCharacters(match[2]).trim();
  if (!output) return null;
  const failed = match?.[1] === "stderr";
  return { content: [{ type: "text", text: output }], provider: null, model: null, stopReason: failed ? "error" : "end_turn", errorMessage: failed ? output : null };
}

export const claudeSubagentPath = (path: string, agentId: string) => join(path.replace(/\.jsonl$/, ""), "subagents", `agent-${agentId}.jsonl`);

export function claudeSubagent(path: string): { agentId: string; parentSessionId: string; parentPath: string } | null {
  const agentId = SUBAGENT_FILE.exec(basename(path))?.[1];
  const folder = dirname(path);
  if (!agentId || basename(folder) !== "subagents") return null;
  const session = dirname(folder);
  return { agentId, parentSessionId: basename(session), parentPath: `${session}.jsonl` };
}

export async function claudeSessionHeader(path: string, signal?: AbortSignal): Promise<SessionHeader | null> {
  const header = await chainedSessionHeader(path, "claude", signal);
  const subagent = claudeSubagent(path);
  if (!header || !subagent) return header;
  const meta = await readFile(path.replace(/\.jsonl$/, ".meta.json"), { encoding: "utf8", signal }).then((raw) => record(JSON.parse(raw)), () => record(null));
  const toolCallId = text(meta.toolUseId);
  return { ...header, nativeSessionId: subagent.agentId, thread: "spawned", parent: { nativeSessionId: subagent.parentSessionId, path: subagent.parentPath, ...(toolCallId ? { toolCallId } : {}) } };
}

/**
 * Claude Code appends one record per content block, linked by `parentUuid` (`logicalParentUuid`
 * across a compaction). A Turn starts at a prompt; its tool results and an interruption share the
 * prompt's `promptId`. Interactive sessions record each end (`turn_duration`), `-p` sessions do not.
 */
export async function readClaudeTranscript(path: string, nativeSessionId: string, signal?: AbortSignal): Promise<NativeTranscript> {
  const read = await readChainedLines(path, signal);
  const sidechain = claudeSubagent(path) !== null;
  const branch = chainBranch(read.lines, (value) => value.isSidechain === true && !sidechain ? "" : text(value.uuid), (value) => text(value.parentUuid) || text(value.logicalParentUuid));
  const turns: NativeTranscriptTurn[] = [];
  const owners = new Map<string, NativeTurnMessage>();
  const calls = new Map<string, unknown>();
  const messageIds = new Map<NativeTurnMessage, string>();
  let cwd = "", cloudSessionId = "";
  let current: NativeTranscriptTurn | null = null;
  let promptId = "", local: "command" | "shell" | null = null, interrupted = false, completedAt = "";
  let clock = RequestClock.recorded();
  let answering: NativeTurnMessage | null = null;
  const answered = () => {
    if (answering) clock.settle({ model: answering.model, usage: answering.usage, status: answering.stopReason === "error" ? "failed" : "completed" });
    answering = null;
  };
  const tasks = new Map<string, Omit<NonNullable<NativeTranscriptTurn["trigger"]>, "taskId">>();
  const unanswered = (turn: NativeTranscriptTurn) => Boolean(local || turn.trigger) && !turn.messages.length;
  const finish = () => {
    if (!current) return;
    if (unanswered(current)) { current = null; return; }
    const last = current.messages.at(-1);
    const status = interrupted || !last || last.stopReason === "tool_use" ? "interrupted" : last.stopReason === "error" ? "failed" : "completed";
    answered();
    const requests = local ? [] : clock.finish(status);
    current.result = { messages: current.messages, completedAt: completedAt || current.startedAt, status, ...(requests.length ? { requests } : {}) };
    turns.push(current);
    current = null;
  };
  for (const line of branch) {
    const value = line.value;
    cwd ||= text(value.cwd);
    if (value.type === "user") {
      const message = record(value.message);
      const results = array(message.content).map(record).filter((block) => block.type === "tool_result");
      const opened = value.isMeta === true || value.isCompactSummary === true || results.length ? null : prompt(message.content);
      if (opened && !(current && text(value.promptId) && text(value.promptId) === promptId)) {
        finish();
        const cohub = record(value.cohub);
        cloudSessionId ||= text(cohub.sessionId);
        // Cohub sends its Turn id as the prompt's record id; a projected record names its Turn.
        const task = notified(opened.content);
        current = startTurn(line, text(value.uuid), turns.at(-1)?.key ?? null, task?.content ?? opened.content, text(cohub.turnId) || text(value.uuid));
        if (task) {
          const launch = tasks.get(task.taskId);
          current.trigger = { taskId: task.taskId, toolCallId: task.toolCallId ?? launch?.toolCallId ?? null, launchedIn: launch?.launchedIn ?? null, thread: launch?.thread ?? null };
        }
        promptId = text(value.promptId); local = opened.local; interrupted = false; completedAt = current.startedAt;
        owners.clear(); messageIds.clear(); calls.clear();
        clock = RequestClock.recorded(); answering = null;
        clock.ready(recordedAt(value));
        continue;
      }
      if (!current) continue;
      const reply = local === "command" && !opened ? commandReply(message.content) : null;
      if (reply) {
        current.messages.push(reply);
        completedAt = iso(value.timestamp);
        extendTurn(current, line, true);
        continue;
      }
      const outcome = record(value.toolUseResult), agentId = text(outcome.agentId);
      if (agentId && results.length === 1) current.spawns = { ...current.spawns, [agentId]: text(results[0]?.tool_use_id) };
      // Bash names its task `backgroundTaskId`, Monitor `taskId`, an Agent left running its `agentId`.
      const agent = outcome.status === "async_launched" && Boolean(agentId);
      const background = agent ? agentId : text(outcome.backgroundTaskId) || text(outcome.taskId);
      if (background && results.length === 1) tasks.set(background, { toolCallId: text(results[0]?.tool_use_id) || null, launchedIn: current.key, thread: agent && !sidechain ? claudeSubagentPath(path, agentId) : null });
      if (results.length) { answered(); clock.ready(recordedAt(value)); }
      for (const block of results) {
        const id = text(block.tool_use_id);
        const owner = owners.get(id);
        if (!owner) continue;
        owner.content.push({ type: "tool_result", tool_use_id: id, content: typeof block.content === "string" ? block.content : streamContent(block.content), is_error: block.is_error === true, ...toolTiming(calls.get(id), value.timestamp) });
      }
      if (array(message.content).some((block) => text(record(block).text).startsWith(INTERRUPTED)) || text(message.content).startsWith(INTERRUPTED)) {
        interrupted = true;
        current.ended = true;
      }
      completedAt = iso(value.timestamp);
      extendTurn(current, line, true);
      continue;
    }
    if (!current) continue;
    if (value.type === "assistant") {
      const native = record(value.message);
      const id = text(native.id);
      let target = current.messages.at(-1);
      if (!target || !id || messageIds.get(target) !== id) {
        target = { content: [], provider: null, model: null, stopReason: null, errorMessage: null };
        current.messages.push(target);
        messageIds.set(target, id);
      }
      if (answering !== target) { answered(); answering = target; }
      clock.running(recordedAt(value));
      const content = streamContent(native.content).filter(nonEmpty);
      for (const block of content) {
        const index = block.type === "tool_use" ? target.content.findIndex((existing) => existing.type === "tool_use" && existing.id === block.id) : -1;
        if (index >= 0) target.content[index] = block; else target.content.push(block);
        if (block.type === "tool_use") { owners.set(block.id, target); if (!calls.has(block.id)) calls.set(block.id, value.timestamp); }
      }
      const model = text(native.model);
      if (model && model !== "<synthetic>") target.model = model;
      if (text(native.stop_reason)) target.stopReason = text(native.stop_reason);
      const usage = streamUsage(native.usage, undefined);
      if (usage) target.usage = usage;
      if (value.isApiErrorMessage === true) {
        target.stopReason = "error";
        target.errorMessage = content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n") || "API error";
      }
      completedAt = iso(value.timestamp);
      extendTurn(current, line, true);
      continue;
    }
    if (value.type === "system" && value.subtype === "turn_duration") current.ended = true;
    const reply = value.type === "system" && value.subtype === "local_command" && local === "command" ? commandReply(value.content) : null;
    if (reply) {
      current.messages.push(reply);
      completedAt = iso(value.timestamp);
      extendTurn(current, line, true);
      continue;
    }
    extendTurn(current, line, false);
  }
  const openFrom = current && unanswered(current) ? current.startBytes : undefined;
  finish();
  return { nativeSessionId, cwd, ...(cloudSessionId ? { cloudSessionId } : {}), turns, prefixes: read.prefixes, ...(openFrom === undefined ? {} : { openFrom }) };
}
