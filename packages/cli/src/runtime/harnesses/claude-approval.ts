import { randomUUID } from "node:crypto";
import { APPROVAL_DECISIONS, APPROVAL_MODES, type ApprovalMode, type RuntimeTurnInput } from "@neta-art/cohub";
import { record, type JsonRecord } from "../json-rpc.js";
import type { ApprovalBroker, ApprovalRequest } from "../native/approvals.js";
import type { AskBroker } from "../native/asks.js";
import { array, text } from "./process.js";
import { nativeAnswers, nativeAsk, unansweredReason } from "./questions.js";

const PERMISSION_MODES: Record<ApprovalMode, string | null> = { inherit: null, auto: "auto", full_access: "bypassPermissions", read_only: "plan" };
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** Cards answer Claude Code's permission prompts, so without `--permission-prompt-tool stdio` no mode is offered. */
export function claudeApprovalModes(help: string): ApprovalMode[] {
  const start = help.search(/--permission-mode\b/);
  const option = start < 0 ? "" : help.slice(start).split(/\n\s*-/)[0] ?? "";
  const choices = new Set([...(/\(choices:([^)]*)\)/.exec(option)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  return APPROVAL_MODES.filter((mode) => mode === "inherit" || choices.has(PERMISSION_MODES[mode] ?? ""));
}

/**
 * The platform's read-only access always wins. No mode follows local settings, as the picker shows;
 * a CLI that cannot ask (no modes) keeps `acceptEdits` (`null`), since its prompts would be denied.
 */
export function claudeApprovalMode(input: RuntimeTurnInput, modes: readonly ApprovalMode[]): ApprovalMode | null {
  if (input.accessMode === "read_only" && input.approvalMode && input.approvalMode !== "read_only") {
    throw new Error("The approval mode conflicts with read-only access");
  }
  if (input.accessMode === "read_only") return "read_only";
  if (!input.approvalMode) return modes.includes("inherit") ? "inherit" : null;
  if (modes.includes(input.approvalMode)) return input.approvalMode;
  throw new Error(`This Claude Code does not support the ${input.approvalMode} approval mode; update Claude Code and restart the Runtime`);
}

export const claudePermissionMode = (mode: Exclude<ApprovalMode, "read_only"> | null) => mode ? PERMISSION_MODES[mode] : "acceptEdits";

const clip = (value: unknown, max: number) => typeof value === "string" && value ? value.slice(0, max) : undefined;
/** What a card cannot show in full is not shown at all: a person approves exactly what runs. */
const whole = (value: unknown, max: number) => typeof value === "string" && value.length > max ? null : text(value) || undefined;

type Remembers = NonNullable<ApprovalRequest["remembers"]>;
const MAX_REMEMBERED = 20;
const TOOL_NAME = /^[A-Za-z][\w-]*$/;

/** Claude Code's suggested allow rules, directories and `acceptEdits`; anything else is dropped. */
function claudeRemembers(suggestions: unknown, withEdits: boolean): Remembers | null {
  const rules = new Set<string>(), directories = new Set<string>();
  let edits = false;
  for (const value of array(suggestions)) {
    const suggestion = record(value);
    if (suggestion.type === "addRules" && suggestion.behavior === "allow") {
      for (const rule of array(suggestion.rules).map(record)) {
        const tool = text(rule.toolName), content = text(rule.ruleContent);
        if (TOOL_NAME.test(tool) && content) rules.add(`${tool}(${content})`);
      }
    } else if (suggestion.type === "addDirectories") {
      for (const directory of array(suggestion.directories).map(text)) if (directory && !directory.startsWith("-")) directories.add(directory);
    } else if (suggestion.type === "setMode" && suggestion.mode === "acceptEdits") edits = withEdits;
  }
  const fits = (items: Set<string>) => items.size <= MAX_REMEMBERED && [...items].every((item) => item.length <= 4096);
  if ((!rules.size && !directories.size && !edits) || !fits(rules) || !fits(directories)) return null;
  return { ...(rules.size ? { rules: [...rules] } : {}), ...(directories.size ? { directories: [...directories] } : {}), ...(edits ? { edits: true } : {}) };
}

function permissionUpdates(remembers: Remembers): JsonRecord[] {
  const rules = (remembers.rules ?? []).map((rule) => {
    const open = rule.indexOf("(");
    return { toolName: rule.slice(0, open), ruleContent: rule.slice(open + 1, -1) };
  });
  return [
    ...(rules.length ? [{ type: "addRules", behavior: "allow", rules, destination: "session" }] : []),
    ...(remembers.directories ? [{ type: "addDirectories", directories: remembers.directories, destination: "session" }] : []),
    ...(remembers.edits ? [{ type: "setMode", mode: "acceptEdits", destination: "session" }] : []),
  ];
}

const grantsOf = (key: string | null, remembers: Remembers | null) => [
  ...(key ? [key] : []),
  ...(remembers?.rules ?? []).map((rule) => `rule:${rule}`),
  ...(remembers?.directories ?? []).map((directory) => `dir:${directory}`),
  ...(remembers?.edits ? ["edits"] : []),
];

type ClaudeApproval = { card: ApprovalRequest; key: string | null; grants: string[]; updates: JsonRecord[] };

/**
 * A `can_use_tool` request shown on a card; other tools are denied.
 * Claude Code reports no working directory: its shell keeps the last `cd`, so none is guessed.
 */
export function claudeApprovalRequest(request: JsonRecord, scopes: { mode: ApprovalMode | null } | null): ClaudeApproval | null {
  const tool = text(request.tool_name), input = record(request.input);
  const reason = clip(tool === "Bash" ? text(input.description) || request.decision_reason : request.decision_reason, 4096);
  const remembers = scopes ? claudeRemembers(request.permission_suggestions, scopes.mode === "inherit") : null;
  const card = (kind: ApprovalRequest["kind"], key: string | null, fields: Partial<ApprovalRequest>): ClaudeApproval => ({
    key,
    grants: grantsOf(key, remembers),
    updates: remembers ? permissionUpdates(remembers) : [],
    card: {
      kind,
      decisions: APPROVAL_DECISIONS.filter((decision) => decision !== "accept_for_session" || key !== null || remembers !== null),
      ...fields,
      ...(remembers ? { remembers } : {}),
      ...(reason ? { reason } : {}),
    },
  });
  if (tool === "Bash") {
    const command = whole(input.command, 16_384);
    return command === null ? null : card("command", command ? `command:${command}` : null, command ? { command } : {});
  }
  if (!EDIT_TOOLS.has(tool)) return null;
  const path = whole(input.file_path ?? input.notebook_path, 4096);
  return path === null ? null : card("file_change", path ? `file:${path}` : null, path ? { paths: [path] } : {});
}

const MAX_SESSIONS = 200;
const MAX_GRANTS = 200;
const GRANT_IDLE_MS = 24 * 60 * 60_000;
const MAX_REPLAY_CHARS = 8_000;

/** Allow for this chat, kept by the Runtime per Cohub Session; Claude's own settings are never written. */
export class SessionGrants {
  private readonly sessions = new Map<string, { keys: Set<string>; usedAt: number }>();

  constructor(private readonly now = Date.now) {}

  covers(sessionId: string, key: string | null): boolean {
    const entry = this.live(sessionId);
    if (!entry || !key || !entry.keys.has(key)) return false;
    this.touch(sessionId, entry);
    return true;
  }

  add(sessionId: string, keys: string[]): void {
    if (!keys.length) return;
    const entry = this.live(sessionId) ?? { keys: new Set<string>(), usedAt: 0 };
    for (const key of keys) { entry.keys.delete(key); entry.keys.add(key); }
    for (const key of entry.keys) { if (entry.keys.size <= MAX_GRANTS) break; entry.keys.delete(key); }
    this.touch(sessionId, entry);
    for (const oldest of this.sessions.keys()) { if (this.sessions.size <= MAX_SESSIONS) break; this.sessions.delete(oldest); }
  }

  /** The newest grants as flags for a new process, bounded below Windows' command line limit. */
  args(sessionId: string, mode: ApprovalMode | null): string[] {
    const keys: string[] = [];
    let budget = MAX_REPLAY_CHARS;
    for (const key of [...this.live(sessionId)?.keys ?? []].reverse()) {
      if (!/^(rule|dir):/.test(key) && key !== "edits") continue;
      budget -= key.length;
      if (budget < 0) break;
      keys.unshift(key);
    }
    const list = (flag: string, prefix: string) => {
      const values = keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
      return values.length ? [flag, ...values] : [];
    };
    return [...list("--allowedTools", "rule:"), ...list("--add-dir", "dir:"), ...(mode === "inherit" && keys.includes("edits") ? ["--permission-mode", "acceptEdits"] : [])];
  }

  private live(sessionId: string) {
    const entry = this.sessions.get(sessionId);
    if (entry && this.now() - entry.usedAt > GRANT_IDLE_MS) this.sessions.delete(sessionId);
    return this.sessions.get(sessionId);
  }

  private touch(sessionId: string, entry: { keys: Set<string>; usedAt: number }) {
    entry.usedAt = this.now();
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, entry);
  }
}

const DENIED = "Approval requires an interactive local client";

/** The `can_use_tool` answer: a card for Bash and file edits, a denial for anything else or without a card. */
export async function answerClaudeApproval(request: JsonRecord, input: RuntimeTurnInput, mode: ApprovalMode | null, approvals: ApprovalBroker, grants: SessionGrants, signal: AbortSignal): Promise<JsonRecord> {
  const allow = { behavior: "allow", updatedInput: record(request.input) };
  const asked = claudeApprovalRequest(request, approvals.scopes ? { mode } : null);
  // A platform read-only Turn is never widened, whoever approves.
  if (!asked || input.accessMode === "read_only" || !approvals.available || signal.aborted) return { behavior: "deny", message: DENIED };
  if (grants.covers(input.sessionId, asked.key)) return allow;
  const decision = await approvals.request(input.sessionId, input.turnId, asked.card, signal);
  // A Turn that ended meanwhile grants nothing, not even to later Turns.
  if (signal.aborted) return { behavior: "deny", message: DENIED };
  if (decision === "decline") return { behavior: "deny", message: "The user declined this tool use" };
  if (decision !== "accept_for_session") return allow;
  grants.add(input.sessionId, asked.grants);
  return asked.updates.length ? { ...allow, updatedPermissions: asked.updates } : allow;
}

/**
 * `AskUserQuestion` asks the person who sent the Turn. Answers go back keyed by question text, as Claude
 * Code expects. No answer is a plain denial the model reads; an interrupt would fail the Turn.
 */
export async function answerClaudeQuestion(request: JsonRecord, input: RuntimeTurnInput, asks: AskBroker, signal: AbortSignal): Promise<JsonRecord> {
  const original = record(request.input);
  const questions = array(original.questions).map(record);
  const ask = nativeAsk(questions.map((question) => ({
    key: text(question.question),
    question: text(question.question),
    options: array(question.options).map(record).map((option) => ({ label: text(option.label), description: text(option.description) })),
    multiple: question.multiSelect === true,
  })));
  if (!ask) return { behavior: "deny", message: "Cohub cannot show these questions; ask in your reply instead" };
  try {
    const outcome = await asks.ask({ sessionId: input.sessionId, turnId: input.turnId, toolCallId: text(request.tool_use_id) || randomUUID(), ask }, signal);
    if (outcome.status !== "answered") return { behavior: "deny", message: unansweredReason(outcome) };
    const values = nativeAnswers(ask, outcome.answers);
    return { behavior: "allow", updatedInput: { ...original, answers: Object.fromEntries(questions.map((question, index) => [text(question.question), (values[index] ?? []).join(", ")])) } };
  } catch (error) {
    return { behavior: "deny", message: error instanceof Error ? error.message : String(error) };
  }
}
