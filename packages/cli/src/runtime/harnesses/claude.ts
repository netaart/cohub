import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ApprovalMode, CanonicalProjectionMessage, ContentBlock, HarnessCommands, NativeProjection } from "@neta-art/cohub";
import { JsonRpcProcess, record, type JsonRecord } from "../json-rpc.js";
import { copyNativeArchive } from "../native/archive.js";
import { projectChainedSession, projectionMeta, projectionToolId, rebindSessionId } from "./chained-projection.js";
import { projectDirectory, projectTranscript } from "./chained-transcript.js";
import { answerClaudeApproval, answerClaudeQuestion, claudeApprovalMode, claudeApprovalModes, claudePermissionMode, SessionGrants } from "./claude-approval.js";
import { CLAUDE_REPLY_ENDED, claudeSessionHeader, claudeSubagent, readClaudeTranscript } from "./claude-transcript.js";
import { array, harnessCommand, text } from "./process.js";
import { catalogCommand, listedCommands, unsupportedCommands } from "./commands.js";
import { DEFAULT_MODEL, READ_ONLY_ARGS, resumesFromProjects, runStreamJson, streamJsonHelp, streamJsonModel, type StreamJsonProfile } from "./stream-json.js";
import { configFilesIn, configuredHost, readConfigs, type ConfiguredEndpoints } from "./endpoints.js";
import type { HarnessModel, LocalHarnessAdapter } from "./types.js";

const MAX_PROJECT_NAME = 200;
const INITIALIZE_TIMEOUT_MS = 30_000;
const dataRoot = () => process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), ".claude");

/**
 * Claude Code names a project directory by replacing every non-alphanumeric UTF-16 unit; a longer
 * name keeps its first 200 units and appends the base-36 Java string hash of the path.
 */
export function claudeProjectName(cwd: string) {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  if (name.length <= MAX_PROJECT_NAME) return name;
  let hash = 0;
  for (let index = 0; index < cwd.length; index++) hash = (hash * 31 + cwd.charCodeAt(index)) | 0;
  return `${name.slice(0, MAX_PROJECT_NAME)}-${Math.abs(hash).toString(36)}`;
}
const MANAGED_SETTINGS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "/Library/Application Support/ClaudeCode/managed-settings.json",
  linux: "/etc/claude-code/managed-settings.json",
  win32: "C:\\Program Files\\ClaudeCode\\managed-settings.json",
};
const CLOUD_PROVIDER_FLAGS = ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_ANTHROPIC_AWS", "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD"];
const enabled = (value: unknown) => typeof value === "string" && !["", "0", "false", "no", "off"].includes(value.trim().toLowerCase());

export function claudeEndpoint(env: Record<string, unknown>, discovered = false): { provider: string; host: string | null } {
  const baseUrl = CLOUD_PROVIDER_FLAGS.some((flag) => enabled(env[flag])) ? "" : text(env.ANTHROPIC_BASE_URL).trim();
  const host = configuredHost(baseUrl);
  if (host === "api.anthropic.com") return { provider: profile.provider, host };
  return { provider: host?.slice(0, 100) ?? (baseUrl || discovered ? "gateway" : profile.provider), host };
}

async function claudeSettingsEnv(cwd: string): Promise<{ env: Record<string, unknown>; since: number }> {
  const managed = MANAGED_SETTINGS[process.platform];
  const dropins = managed ? join(dirname(managed), "managed-settings.d") : null;
  const paths = [join(dataRoot(), "settings.json"), join(cwd, ".claude", "settings.json"), join(cwd, ".claude", "settings.local.json"),
    ...(managed && dropins ? [managed, dropins, ...await configFilesIn(dropins, ".json")] : [])];
  const { values, since } = await readConfigs(paths, JSON.parse);
  return { env: Object.assign({}, ...values.map((value) => record(record(value).env))), since };
}

async function claudeRunEnv(cwd: string): Promise<{ env: Record<string, unknown>; since: number }> {
  const settings = await claudeSettingsEnv(cwd);
  return { env: process.env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST ? process.env : { ...process.env, ...settings.env }, since: settings.since };
}

export async function claudeEndpoints(cwd: string): Promise<ConfiguredEndpoints> {
  const { env, since } = await claudeSettingsEnv(cwd);
  const { host } = claudeEndpoint(env);
  return { since, host: () => host };
}

export const claudeProjectDirectory = (cwd: string) => join(dataRoot(), "projects", claudeProjectName(cwd));
const projectsRoot = () => join(dataRoot(), "projects");
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Every subdirectory's project name starts with this; a hashed long name keeps its first 200 units. */
const projectPrefix = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, "-").slice(0, MAX_PROJECT_NAME);

const grants = new SessionGrants();
/** Probed once per executable and again with each catalog refresh; a failed probe is retried. */
const supportedModes = new Map<string, Promise<ApprovalMode[]>>();

/**
 * `--permission-prompt-tool` is hidden from `--help`, so the CLI must accept it to answer `initialize`.
 * A CLI that rejects it offers no modes; any other failure is retried.
 */
function probeApprovalModes(executable: string, cwd: string): Promise<ApprovalMode[]> {
  const probe = (async () => {
    const help = await streamJsonHelp(profile, executable, cwd);
    try { await claudeInitialize(executable, cwd, ["--permission-prompt-tool", "stdio"]); }
    catch (error) {
      if (error instanceof Error && /unknown option '--permission-prompt-tool'/.test(error.message)) return [];
      throw error;
    }
    return claudeApprovalModes(help);
  })();
  supportedModes.set(executable, probe);
  probe.catch(() => { if (supportedModes.get(executable) === probe) supportedModes.delete(executable); });
  return probe;
}

const profile: StreamJsonProfile = {
  harness: "claude",
  label: "Claude Code",
  binary: "claude",
  provider: "anthropic",
  /** A Turn naming the generic gateway is believed: a detached Runtime's catalog was discovered by its launcher. */
  async endpoint(cwd, named) {
    const { env, since } = await claudeRunEnv(cwd);
    const { provider, host } = claudeEndpoint(env, gatewayDiscovered || named === "gateway");
    return { provider, endpoints: { since, host: () => host } };
  },
  dataRoot,
  projectDirectory: claudeProjectDirectory,
  effortLevels: ["low", "medium", "high", "xhigh", "max"],
  promptUuid: true,
  warm: true,
  tunes: true,
  // Their schedules live in the process, which Cohub closes when idle; Cohub schedules prompts itself.
  args: ["--disallowedTools", "ScheduleWakeup,CronCreate,CronDelete,CronList"],
  async approvals(executor, input) {
    const executable = executor.executables.claude || profile.binary;
    const modes = await (supportedModes.get(executable) ?? probeApprovalModes(executable, executor.cwd)).catch((): ApprovalMode[] => []);
    const mode = claudeApprovalMode(input, modes);
    if (mode === "read_only") return { args: READ_ONLY_ARGS };
    const permission = claudePermissionMode(mode);
    return {
      args: [...(modes.length ? ["--permission-prompt-tool", "stdio"] : []), ...(permission ? ["--permission-mode", permission] : [])],
      ...(modes.length ? { spawnArgs: grants.args(input.sessionId, mode), answer: (request, signal) => request.tool_name === "AskUserQuestion"
        ? answerClaudeQuestion(request, input, executor.asks, signal)
        : answerClaudeApproval(request, input, mode, executor.approvals, grants, signal) } : {}),
    };
  },
};

function anthropicBlock(block: ContentBlock): Record<string, unknown> | null {
  if (block.type === "text") return { type: "text", text: block.text };
  if (block.type === "thinking") return !block.signature ? null : block.redacted ? { type: "redacted_thinking", data: block.signature } : { type: "thinking", thinking: block.thinking, signature: block.signature };
  if (block.type === "image" && block.source.type === "base64") return { type: "image", source: { type: "base64", media_type: block.source.media_type, data: block.source.data } };
  if (block.type === "tool_use") return { type: "tool_use", id: projectionToolId(block.id), name: block.name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 128) || "tool", input: block.input };
  if (block.type === "tool_result") {
    const content = typeof block.content === "string" ? block.content : block.content.map(anthropicBlock).filter((item) => item !== null);
    return { type: "tool_result", tool_use_id: projectionToolId(block.tool_use_id), content, is_error: block.is_error ?? false };
  }
  return null;
}

let gatewayDiscovered = false;
const fromGateway = (model: unknown) => text(record(model).description).startsWith("From gateway");

/** Only the endpoint that signed thinking accepts it; an unnamed gateway replays nothing. */
const replayableOn = (endpoint: string) => (message: CanonicalProjectionMessage) => endpoint !== "gateway" && message.provider === endpoint;

/** Claude Code merges consecutive assistant records sharing a message id; each projected call gets its own. */
function withAssistantIds(projection: NativeProjection): NativeProjection {
  return { ...projection, records: projection.records.map((entry) => entry.record.type !== "assistant" ? entry : {
    ...entry, record: { ...entry.record, message: { id: `msg_${String(entry.record.uuid).replaceAll("-", "")}`, ...(entry.record.message as Record<string, unknown>) } },
  }) };
}

/** Claude Code's own `/model` list (what the SDK's `supportedModels()` reads), gateway-discovered models included. */
async function claudeInitialize(executable: string, cwd: string, extra: string[] = []): Promise<JsonRecord> {
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", ...extra];
  const host = new JsonRpcProcess(...harnessCommand(executable, args, cwd), cwd, "stream");
  const requestId = randomUUID();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<JsonRecord>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Claude Code initialize timed out")), INITIALIZE_TIMEOUT_MS);
      host.onFailure(reject);
      host.onEvent((event) => {
        const response = record(event.response);
        if (event.type !== "control_response" || response.request_id !== requestId) return;
        if (response.subtype === "success") resolve(record(response.response));
        else reject(new Error(text(response.error) || "Claude Code initialize failed"));
      });
      host.write({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } });
    });
  } finally {
    clearTimeout(timer);
    await host.close();
  }
}

/** Sessions pin a model by this name, so it keeps reading only the Runtime's own base URL. */
const catalogProvider = (discovered = false) => claudeEndpoint({ ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL }, discovered).provider;

function claudeModelCatalog(entries: unknown[]): HarnessModel[] {
  const provider = catalogProvider(entries.some(fromGateway));
  const seen = new Set<string>();
  return entries.flatMap((value) => {
    const model = record(value);
    const id = text(model.value);
    if (!id || id.length > 255 || seen.has(id)) return [];
    seen.add(id);
    const effortLevels = model.supportsEffort === true ? array(model.supportedEffortLevels).filter((level): level is string => typeof level === "string") : [];
    return [streamJsonModel(profile, id, (text(model.displayName) || id).slice(0, 255), {
      reasoning: effortLevels.length > 0, effortLevels, isDefault: id === DEFAULT_MODEL, provider,
    })];
  });
}

const LISTED_BUILTINS = new Set(["usage", "context", "init", "security-review", "simplify"]);
/** Built-ins that would change the session behind Cohub; refused by name. */
const SESSION_BUILTINS = new Set(["clear", "compact", "model", "effort", "fast", "rename", "resume", "rewind", "branch", "advisor", "output-style", "login", "logout", "exit"]);

export function claudeCommands(entries: unknown[]): HarnessCommands {
  const unsupported: unknown[] = [...SESSION_BUILTINS];
  const listed = entries.map(record).map((entry) => {
    const name = text(entry.name);
    const builtin = entry.builtin === true;
    if (SESSION_BUILTINS.has(name)) {
      unsupported.push(...array(entry.aliases));
      return null;
    }
    if (name.startsWith("_") || builtin && !LISTED_BUILTINS.has(name)) return null;
    return catalogCommand(name, "/", builtin ? "builtin" : "custom", entry);
  });
  return { listed: listedCommands(listed), unsupported: unsupportedCommands(unsupported) };
}

export const claudeHarness: LocalHarnessAdapter = {
  id: "claude",
  binary: profile.binary,
  async catalog(executable, cwd, options) {
    await streamJsonHelp(profile, executable, cwd);
    let commands = claudeCommands([]);
    try {
      const initialized = await claudeInitialize(executable, cwd);
      const entries = array(initialized.models);
      gatewayDiscovered = entries.some(fromGateway);
      commands = claudeCommands(array(initialized.commands));
      const models = claudeModelCatalog(entries);
      if (models.some((model) => model.isDefault)) return { models, commands };
      if (options?.strict) throw new Error("Claude Code initialize lists no default model");
    } catch (error) {
      // A CLI without the initialize model list keeps the account aliases.
      if (options?.strict) throw error;
    }
    // Aliases follow the signed-in account; Haiku takes no effort level.
    const provider = catalogProvider();
    return { models: [
      streamJsonModel(profile, DEFAULT_MODEL, "Default", { reasoning: true, isDefault: true, provider }),
      streamJsonModel(profile, "opus", "Claude Opus", { reasoning: true, provider }),
      streamJsonModel(profile, "sonnet", "Claude Sonnet", { reasoning: true, provider }),
      streamJsonModel(profile, "haiku", "Claude Haiku", { reasoning: false, provider }),
    ], commands };
  },
  approvalModes: probeApprovalModes,
  run: (executor, turn) => runStreamJson(profile, executor, turn),
  session: {
    path: (nativeSessionId, cwd) => join(claudeProjectDirectory(cwd), `${nativeSessionId}.jsonl`),
    startsWithoutFile: true,
    resumes: (session) => resumesFromProjects(profile, session),
    project: (input) => withAssistantIds(projectChainedSession(input, "claude", { id: "uuid", parent: "parentUuid" }, (segment) => {
      const content = segment.blocks.map(anthropicBlock).filter((block) => block !== null);
      return [{
        isSidechain: false, userType: "external", cwd: input.cwd, sessionId: input.nativeSessionId, version: "cohub",
        type: segment.role, timestamp: segment.message.createdAt || input.timestamp || new Date(0).toISOString(),
        ...(segment.compactSummary ? { isCompactSummary: true } : {}),
        message: segment.role === "user"
          ? { role: "user", content }
          : {
            type: "message", role: "assistant", model: segment.message.model || "cohub", content,
            stop_reason: segment.blocks.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn", stop_sequence: null,
            usage: { input_tokens: 0, output_tokens: 0 },
          },
        cohub: projectionMeta(input, segment.message),
      }];
    }, replayableOn(input.provider ?? profile.provider))),
    rebind: rebindSessionId,
    archive: {
      // The copy takes a fresh id: the archived one may already exist here, and is never replaced.
      target: ({ id, cwd }) => join(claudeProjectDirectory(cwd), `${id}.jsonl`),
      async import(input) {
        const { checksum } = await copyNativeArchive({ ...input, sessionId: input.id });
        return { checksum, nativeSessionId: input.id };
      },
    },
  },
  transcript: {
    roots: () => [projectsRoot()],
    acceptsDirectory: (path, root, cwd) => projectDirectory(path, root, projectPrefix(cwd))
      || (SESSION_ID.test(basename(path)) && projectDirectory(dirname(path), root, projectPrefix(cwd)))
      || (basename(path) === "subagents" && projectDirectory(dirname(dirname(path)), root, projectPrefix(cwd))),
    acceptsTranscript: (path, cwd) => projectTranscript(claudeSubagent(path)?.parentPath ?? path, projectsRoot(), projectPrefix(cwd)),
    header: (path, signal) => claudeSessionHeader(path, signal),
    read: (path, signal) => readClaudeTranscript(path, claudeSubagent(path)?.agentId ?? basename(path, ".jsonl"), signal),
    boundaries: ['"promptSource"', '<command-name>', '<local-command-std', '"subtype":"local_command"', '"subtype":"turn_duration"', '"interruptedMessageId"', '"isApiErrorMessage":true', ...CLAUDE_REPLY_ENDED.map((reason) => `"stop_reason":"${reason}"`)],
    turnEndRecorded: false,
    replyEnded: (turn) => CLAUDE_REPLY_ENDED.includes(turn.messages.at(-1)?.stopReason ?? ""),
    userFinalMarked: false,
    globalTurnKeys: false,
    marksCohubTurns: true,
    endpoints: claudeEndpoints,
  },
};
