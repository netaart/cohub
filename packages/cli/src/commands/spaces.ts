import { readdir, stat } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { APPROVAL_MODES, harnessLabel, harnessSchema, NATIVE_STOP_CONFIRMATION_REQUIRED, isApprovalMode, isModelThinkingLevel, MODEL_THINKING_LEVELS, PROMPT_CACHE_TTLS, readSentTurns, readSessionTurnOrigin, readTurnHooksMeta, readTurnSpeech, resolveCohubEnvironment, resolveHarness, type HarnessKind, type PromptCacheTtl } from "@neta-art/cohub";
import type {
  CohubHttpClient,
  ContentBlock,
  CreateSpaceInput,
  LabelListItem,
  LabelResourceType,
  SpaceListPage,
  SpaceOverview,
  SessionTurnRecord,
  SessionTurnResponse,
  SpaceRecord,
} from "@neta-art/cohub";
import type { Command } from "commander";
import { uploadAvatarAsset, uploadChatImageAsset, uploadLikeStickerAsset } from "../avatar.js";
import { createClient, createRealtimeClient } from "../client.js";
import { collectOption, readPromptContent } from "../command-input.js";
import { table, json as outJson, jsonRequested, ok, error, reportError, handleHttp, formatEpochMs, truncateText, excerptColumn, spinner, turnUserColumn } from "../output.js";
import { SESSION_INITIATOR_COLUMN, SESSION_STATUS_COLUMN, sessionArchiveFilter } from "../session-status.js";
import { explicitSpace, failSpaceTarget, resolveSpace, resolveSpacePath, resolveSpaceRef, resolveSpaceTarget } from "../space.js";
import { uploadLocalFiles, type LocalUploadEntry } from "../space-files/upload.js";
import {
  finalReplyText,
  parseWaitTimeout,
  TurnWaitAbortedError,
  TurnWaitTimeoutError,
  waitForTurn,
  type TurnWaitResult,
} from "../turn-wait.js";
import { registerDecisionCommand } from "./decision.js";
import { registerApprovals } from "./approvals.js";
import { registerAskCommand } from "./ask.js";
import { registerSpaceCommerce } from "./space-commerce.js";
import { exitOnClosedStdout, fileJson, formatBytes, registerSpaceFileTransfer, writeFileBody } from "./space-files.js";
import { registerSpaceWallet } from "./space-wallet.js";
import { registerSpaceActivity } from "./space-activity.js";
import { registerSpaceDisplays } from "./space-displays.js";
import { registerSpaceInvitations } from "./space-invitations.js";
import { registerSpaceTurns } from "./space-turns.js";
import { registerSpaceChannels } from "./space-channels.js";
import { registerSpaceWebhooks } from "./space-webhooks.js";
import { registerSpaceEnv } from "./space-env.js";

type ModOptions = {
  json?: boolean;
  name?: string;
  slug?: string;
  yes?: boolean;
};

type SpaceUpdateOptions = {
  name?: string;
  slug?: string;
  json?: boolean;
};

export type SpaceCreateOptions = {
  name: string;
  description?: string;
  checkpoint?: string;
  image?: string;
  autoDestroy?: string;
  idleTtl?: string;
  spec?: string;
  json?: boolean;
};

type PromptOptions = {
  session?: string;
  title?: string;
  model?: string;
  provider?: string;
  harness?: HarnessKind;
  thinkingLevel?: string;
  contextWindow?: string;
  compactFirst?: boolean;
  approvalMode?: string;
  serviceTier?: string;
  readOnly?: boolean;
  steer?: boolean;
  delayMs?: string;
  at?: string;
  cron?: string;
  timezone?: string;
  label?: string[];
  env?: string[];
  image?: string[];
  note?: boolean;
  chat?: boolean;
  systemPrompt?: string;
  systemMessage?: string;
  temperature?: string;
  maxTokens?: string;
  cacheTtl?: string;
  reply?: boolean;
  wait?: boolean;
  stream?: boolean;
  timeout?: string;
  abortOnTimeout?: boolean;
  json?: boolean;
};

type TurnWaitCliOptions = Pick<PromptOptions, "stream" | "timeout" | "abortOnTimeout" | "json">;

type CompletionOptions = {
  model?: string;
  provider?: string;
  systemPrompt?: string;
  stream?: boolean;
  temperature?: string;
  maxTokens?: string;
  thinkingLevel?: string;
  promptCacheKey?: string;
  cacheTtl?: string;
  json?: boolean;
};

type UploadOptions = {
  dir?: string;
  json?: boolean;
};

const cliEnv = resolveCohubEnvironment();
const defaultIdleTtlSeconds = cliEnv === "prod" ? 60 * 60 : 5 * 60;
const SPACE_ROLES = ["host", "builder", "guest"] as const;
const SANDBOX_SPEC_IDS = ["standard", "boost", "ultra"] as const;
const LABEL_RESOURCE_TYPES = ["session", "checkpoint", "file"] as const;
/** Table cell width for space descriptions; `--json` keeps the full value. */
const SPACE_DESCRIPTION_COLUMN_WIDTH = 40;

function printSpaceOverview({ apps, schedules, days }: SpaceOverview): void {
  const revenue = apps.revenue ? `$${apps.revenue.usd.toFixed(2)}${apps.revenue.partial ? "+" : ""}` : undefined;
  const runs = schedules ? `${schedules.runs} in ${days}d, ${schedules.failed} failed` : undefined;
  console.log();
  table([{ ...apps, revenue, active: schedules?.active, runs }], [
    { key: "count", label: "Apps" },
    { key: "views", label: "Views" },
    { key: "likes", label: "Likes" },
    ...(revenue ? [{ key: "revenue", label: "Revenue" }] : []),
    ...(schedules ? [{ key: "active", label: "Schedules" }, { key: "runs", label: "Runs" }] : []),
  ]);
}

function parseInteger(value: string, name: string, options: { min?: number; max?: number } = {}): number {
  if (!/^-?\d+$/.test(value.trim())) return error(`Invalid ${name}`, `${name} must be an integer`);
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed)) return error(`Invalid ${name}`, `${name} must be a safe integer`);
  if (options.min !== undefined && parsed < options.min) return error(`Invalid ${name}`, `${name} must be at least ${options.min}`);
  if (options.max !== undefined && parsed > options.max) return error(`Invalid ${name}`, `${name} must be at most ${options.max}`);
  return parsed;
}

function parseEnvOptions(values: string[] | undefined): Record<string, string> | undefined {
  if (!values?.length) return undefined;
  const env: Record<string, string> = {};
  for (const value of values) {
    const index = value.indexOf("=");
    if (index <= 0) return error("Invalid env", "Use --env KEY=value");
    const name = value.slice(0, index).trim();
    if (!name) return error("Invalid env", "Env name is required");
    env[name] = value.slice(index + 1);
  }
  return env;
}

function parseChoice<const T extends readonly string[]>(value: string, name: string, choices: T): T[number] {
  if ((choices as readonly string[]).includes(value)) return value as T[number];
  return error(`Invalid ${name}`, `Use one of: ${choices.join(", ")}`);
}

function parseNullableRole(value: string | undefined, name: string): "host" | "builder" | "guest" | null {
  if (value === undefined || value === "null") return null;
  return parseChoice(value, name, SPACE_ROLES);
}

const parseAutoDestroy = (opts: { autoDestroy?: string; idleTtl?: string }) => {
  const mode = opts.autoDestroy ?? (opts.idleTtl ? "idle" : undefined);
  if (!mode) return undefined;
  if (mode === "never") return { mode: "never" as const };
  if (mode !== "idle") return error("Invalid auto destroy mode", "Use --auto-destroy idle or --auto-destroy never");
  const ttlSeconds = parseInteger(opts.idleTtl ?? String(defaultIdleTtlSeconds), "idle TTL", { min: 60, max: 30 * 24 * 60 * 60 });
  return { mode: "idle" as const, ttlSeconds };
};

const parseSandboxSpec = (value: string | undefined) => value ? parseChoice(value, "sandbox spec", SANDBOX_SPEC_IDS) : undefined;

async function resolveGuestApp(client: ReturnType<typeof createClient>, spaceId: string, value: string) {
  if (value === "none") return null;
  const { apps } = await client.apps.listBySpace(spaceId);
  const app = apps.find((item) => item.id === value || item.slug === value);
  if (!app) return error("App not found", `No App "${value}" in this Space`);
  return { appId: app.id };
}

export function buildSpaceCreateInput(opts: SpaceCreateOptions): CreateSpaceInput {
  const autoDestroy = parseAutoDestroy(opts);
  const spec = parseSandboxSpec(opts.spec);
  const image = opts.image ? parseChoice(opts.image, "sandbox image", ["default", "game"] as const) : undefined;
  const checkpointId = opts.checkpoint?.trim();
  if (opts.checkpoint !== undefined && !checkpointId) {
    return error("Invalid checkpoint", "Checkpoint ID is required");
  }

  return {
    name: opts.name,
    description: opts.description,
    ...(checkpointId
      ? { bootstrapSource: { type: "checkpoint", checkpointId } as const }
      : {}),
    ...((autoDestroy || spec || image)
      ? {
          config: {
            sandbox: {
              ...(autoDestroy ? { autoDestroy } : {}),
              ...(spec ? { spec } : {}),
              ...(image ? { image } : {}),
            },
          },
        }
      : {}),
  };
}

const formatAutoDestroy = (policy: { mode: "idle"; ttlSeconds: number } | { mode: "never" } | undefined) => {
  if (!policy) return `${cliEnv === "prod" ? "12h" : "10m"} (default)`;
  if (policy.mode === "never") return "never";
  if (policy.ttlSeconds % 86400 === 0) return `${policy.ttlSeconds / 86400}d`;
  if (policy.ttlSeconds % 3600 === 0) return `${policy.ttlSeconds / 3600}h`;
  if (policy.ttlSeconds % 60 === 0) return `${policy.ttlSeconds / 60}m`;
  return `${policy.ttlSeconds}s`;
};

const slashPath = (value: string) => value.split(sep).join("/");

const walkUploadPath = async (localPath: string, root: string): Promise<LocalUploadEntry[]> => {
  const info = await stat(localPath);
  const name = basename(localPath);
  const relativePath = slashPath(relative(root, localPath) || name);

  if (info.isDirectory()) {
    const children = await readdir(localPath);
    const nested = await Promise.all(children.map((child) => walkUploadPath(resolve(localPath, child), root)));
    return nested.flat();
  }
  if (!info.isFile()) return [];

  return [{ localPath, relativePath, size: info.size }];
};

// Upload semantics: a file keeps its name, and a directory contributes its
// contents directly under the target dir — like `aws s3 cp dir remote:path`
// or `rclone copy`.
export const planUploadInput = async (input: string): Promise<LocalUploadEntry[]> => {
  const localPath = resolve(input);
  const info = await stat(localPath);
  if (!info.isDirectory()) return walkUploadPath(localPath, dirname(localPath));
  const children = await readdir(localPath);
  const nested = await Promise.all(children.map((child) => walkUploadPath(resolve(localPath, child), localPath)));
  return nested.flat();
};

export async function collectUploadFiles(paths: string[]): Promise<LocalUploadEntry[]> {
  if (paths.length === 0) return error("No files provided", "Pass one or more local files or directories.");
  const files = (await Promise.all(paths.map(planUploadInput))).flat();
  if (files.length === 0) return error("No regular files found");
  const seen = new Map<string, string>();
  for (const file of files) {
    const source = seen.get(file.relativePath);
    if (source) throw new Error(`Duplicate upload path "${file.relativePath}" from ${source} and ${file.localPath}`);
    seen.set(file.relativePath, file.localPath);
  }
  return files;
}

async function uploadFiles(command: Command, paths: string[], opts: UploadOptions): Promise<void> {
  const spaceId = await resolveSpace(command);
  const client = createClient();
  try {
    const files = await collectUploadFiles(paths);
    const targetDir = opts.dir === undefined ? undefined : await resolveSpacePath(spaceId, opts.dir);
    const { uploaded, uploadIds } = await uploadLocalFiles(client.space(spaceId).files, files, { targetDir });
    if (jsonRequested(opts)) return outJson({ ok: true, uploaded, uploadId: uploadIds[0], uploadIds, files: files.length });
    ok(`Uploaded ${files.length} file${files.length === 1 ? "" : "s"}`);
  } catch (e: unknown) {
    handleHttp(e);
  }
}

async function confirmRestart(opts: { yes?: boolean }): Promise<void> {
  if (opts.yes) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return error("Confirmation required", "Pass --yes to restart the sandbox automatically.");
  process.stdout.write("Changing mods restarts the sandbox and may interrupt running work. Continue? [y/N] ");
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
    break;
  }
  const answer = Buffer.concat(chunks).toString().trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") return error("Cancelled");
}

function parseWaitFlags(opts: Pick<PromptOptions, "timeout" | "abortOnTimeout">): number | undefined {
  if (opts.abortOnTimeout && opts.timeout === undefined) {
    return error("Conflicting options", "--abort-on-timeout requires --timeout");
  }
  if (opts.timeout === undefined) return undefined;
  try {
    return parseWaitTimeout(opts.timeout);
  } catch (cause: unknown) {
    return error("Invalid timeout", cause instanceof Error ? cause.message : String(cause));
  }
}

function formatWaitResumeCommand(spaceId: string, sessionId: string, turnId: string): string {
  // `--base-url` lands in COHUB_BASE_URL, so this keeps the resume on the same deployment.
  const baseUrl = process.env.COHUB_BASE_URL?.trim();
  const quoted = baseUrl && (/^[\w@%+=:,./-]+$/.test(baseUrl) ? baseUrl : `'${baseUrl.replaceAll("'", `'"'"'`)}'`);
  return `cohub ${quoted ? `--base-url ${quoted} ` : ""}-s ${spaceId} spaces sessions turns wait ${sessionId} ${turnId}`;
}

async function runTurnWait(input: {
  spaceId: string;
  sessionId: string;
  turnId: string;
  initial?: SessionTurnResponse;
  stream: boolean;
  timeoutMs?: number;
  abortOnTimeout?: boolean;
  json: boolean;
}): Promise<TurnWaitResult> {
  const realtimeClient = createRealtimeClient();
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const showSpinner = !input.json && !input.stream;
  const spin = showSpinner ? spinner() : null;
  if (spin) spin.start(`Waiting for turn ${input.turnId}`);

  try {
    const waited = await waitForTurn({
      client: realtimeClient,
      spaceId: input.spaceId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      initial: input.initial,
      timeoutMs: input.timeoutMs,
      abortOnTimeout: input.abortOnTimeout,
      signal: controller.signal,
      onTextDelta: input.stream && !input.json
        ? (delta) => { process.stdout.write(delta); }
        : undefined,
      onStatus: spin
        ? (status, id) => { spin.update(`Turn ${id} (${status})`); }
        : undefined,
      onTurnMerged: (fromId, toId) => {
        if (spin) spin.update(`Turn ${fromId} merged into ${toId}`);
        else if (!input.json) process.stderr.write(`\n  ↳ Turn ${fromId} merged into ${toId}; continuing to wait\n`);
      },
    });
    if (spin) spin.stop(`Turn ${waited.resolvedTurnId} ${waited.response.turn.status === "suspended" ? "waiting for an answer" : waited.response.turn.status}`);
    return waited;
  } catch (cause: unknown) {
    if (cause instanceof TurnWaitTimeoutError || cause instanceof TurnWaitAbortedError) {
      const timedOut = cause instanceof TurnWaitTimeoutError;
      const { spaceId, sessionId, turnId } = cause.ref;
      if (spin) spin.stop(timedOut ? `Timed out waiting for turn ${turnId}` : `Stopped waiting for turn ${turnId}`);
      const resumeCommand = formatWaitResumeCommand(spaceId, sessionId, turnId);
      if (input.json) {
        process.stderr.write(`${JSON.stringify({
          code: timedOut ? "TURN_WAIT_TIMEOUT" : "TURN_WAIT_INTERRUPTED",
          message: cause.message,
          spaceId,
          sessionId,
          turnId,
          ...(timedOut
            ? { timeoutMs: cause.timeoutMs, abortedCloudTurn: cause.abortedCloudTurn, abortError: cause.abortError }
            : { stopRequested: cause.stopRequested }),
          resumeCommand,
        }, null, 2)}\n`);
      } else if (!timedOut) {
        const state = cause.stopRequested ? "a stop was requested for the cloud turn" : "the cloud turn keeps running";
        reportError(`Stopped waiting; ${state}`, `Check it with: ${resumeCommand}`);
      } else if (cause.abortedCloudTurn) {
        reportError("Timed out waiting for turn", `Requested a stop for turn ${turnId}. Check status: ${resumeCommand}`);
      } else {
        const stop = cause.abortError ? `Could not stop the turn: ${cause.abortError}. ` : "";
        reportError("Timed out waiting for turn", `${stop}The turn may still be running. Resume waiting with: ${resumeCommand}`);
      }
      process.exit(timedOut ? 1 : 130);
    }
    if (spin) spin.stop("Wait failed");
    throw cause;
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await realtimeClient.disconnect().catch(() => undefined);
  }
}

function renderWaitedTurn(waited: TurnWaitResult, options: { stream: boolean; json: boolean; sendResult?: Record<string, unknown> }): void {
  const { turn } = waited.response;
  const succeeded = turn.status === "completed";
  if (options.json) {
    outJson({
      ...(options.sendResult ?? { spaceId: waited.spaceId, sessionId: waited.sessionId, turnId: waited.turnId }),
      ...waited.response,
      resolvedTurnId: waited.resolvedTurnId,
      ...(waited.mergedChain.length ? { mergedChain: waited.mergedChain } : {}),
    });
  } else {
    const reply = finalReplyText(turn);
    if (options.stream && waited.streamedText) process.stdout.write("\n");
    if (!(options.stream && waited.streamComplete) && reply) {
      if (options.stream) process.stderr.write("\n  ↳ Stream missed some output; full reply:\n\n");
      process.stdout.write(reply.endsWith("\n") ? reply : `${reply}\n`);
    }
  }
  if (succeeded) return;
  if (options.json) {
    process.exitCode = 1;
    return;
  }
  if (turn.status === "suspended") {
    reportError(`Turn ${turn.id} is waiting for an answer`, `Check it with: ${formatWaitResumeCommand(waited.spaceId, waited.sessionId, turn.id)}`);
    return;
  }
  const billingNote = turn.summary?.reason === "billing"
    ? "Stopped: insufficient balance. Manage billing at your Cohub account settings."
    : undefined;
  // Not error(): exiting right away would cut off the reply still draining to a pipe.
  reportError(`Turn ${turn.status} (${turn.id})`, turn.errorMessage || billingNote || turn.summary?.reason || undefined);
}

async function sendPrompt(command: Command, words: string[], opts: PromptOptions): Promise<void> {
  const content = await readPromptContent(words, { allowEmpty: Boolean(opts.image?.length) });
  const scheduleFlags = [opts.delayMs, opts.at, opts.cron].filter((value) => value !== undefined);
  if (scheduleFlags.length > 1) return error("Conflicting schedule", "Use only one of --delay-ms, --at, or --cron");
  if (opts.cron && !opts.timezone) return error("Missing timezone", "--timezone is required with --cron");
  const shouldWait = Boolean(opts.wait || opts.stream);
  if (opts.timeout !== undefined && !shouldWait) {
    return error("Conflicting options", "--timeout requires --wait or --stream");
  }
  if (shouldWait && (opts.note || opts.reply || scheduleFlags.length || opts.timezone !== undefined)) {
    return error("Conflicting options", "--wait and --stream cannot be combined with --note, --reply, or scheduling");
  }
  const timeoutMs = parseWaitFlags(opts);
  if (opts.note) {
    const agentOnly = Object.entries({
      "--delay-ms": opts.delayMs, "--at": opts.at, "--cron": opts.cron, "--harness": opts.harness, "--model": opts.model, "--provider": opts.provider,
      "--thinking-level": opts.thinkingLevel, "--context-window": opts.contextWindow, "--compact-first": opts.compactFirst, "--approval-mode": opts.approvalMode, "--service-tier": opts.serviceTier,
      "--read-only": opts.readOnly, "--steer": opts.steer, "--env": opts.env?.length,
    }).flatMap(([flag, value]) => value ? [flag] : []);
    if (agentOnly.length) return error("Conflicting options", `--note cannot be combined with ${agentOnly.join(", ")}`);
  }
  if (opts.compactFirst && (scheduleFlags.length || !opts.session)) {
    return error("Conflicting options", "--compact-first needs --session and an immediate prompt");
  }
  if (opts.reply && (opts.note || scheduleFlags.length)) {
    return error("Conflicting options", "--reply cannot be combined with --note or scheduling");
  }
  if (!opts.chat) {
    const chatOnly = Object.entries({
      "--system-prompt": opts.systemPrompt, "--system-message": opts.systemMessage, "--temperature": opts.temperature,
      "--max-tokens": opts.maxTokens, "--cache-ttl": opts.cacheTtl,
    })
      .flatMap(([flag, value]) => value ? [flag] : []);
    if (chatOnly.length) return error("Missing --chat", `${chatOnly.join(", ")} ${chatOnly.length === 1 ? "needs" : "need"} --chat`);
  } else {
    const agentOnly = Object.entries({
      "--note": opts.note, "--reply": opts.reply, "--approval-mode": opts.approvalMode, "--service-tier": opts.serviceTier,
      "--read-only": opts.readOnly, "--env": opts.env?.length, "--harness": opts.harness && opts.harness !== "cohub",
    }).flatMap(([flag, value]) => value ? [flag] : []);
    if (agentOnly.length) return error("Conflicting options", `--chat cannot be combined with ${agentOnly.join(", ")}`);
  }
  const temperature = opts.temperature !== undefined ? Number(opts.temperature) : undefined;
  if (temperature !== undefined && !Number.isFinite(temperature)) return error("Invalid temperature", "--temperature must be a number");
  const maxTokens = opts.maxTokens !== undefined ? parseInteger(opts.maxTokens, "max-tokens", { min: 1 }) : undefined;
  const cacheTtl = parseCacheTtl(opts.cacheTtl);
  if (cacheTtl === null) return error("Invalid cache TTL", `Use ${PROMPT_CACHE_TTLS.join("|")}`);
  if (opts.systemMessage !== undefined && !opts.systemMessage.trim()) return error("Invalid system message", "--system-message is empty");

  const requestedThinkingLevel = opts.thinkingLevel?.trim() || undefined;
  const thinkingLevel = isModelThinkingLevel(requestedThinkingLevel) ? requestedThinkingLevel : undefined;
  if (requestedThinkingLevel && !thinkingLevel) {
    return error("Invalid thinking level", `Use ${MODEL_THINKING_LEVELS.join("|")}`);
  }
  if (opts.approvalMode !== undefined && !isApprovalMode(opts.approvalMode)) return error("Invalid approval mode", `Use ${APPROVAL_MODES.join("|")}`);
  const contextWindow = opts.contextWindow !== undefined ? parseInteger(opts.contextWindow, "context-window", { min: 1 }) : undefined;

  const spaceId = await resolveSpace(command, { home: true });
  const client = createClient();
  try {
    const schedule = opts.delayMs
      ? { mode: "delay" as const, delayMs: parseInteger(opts.delayMs, "delay", { min: 1 }) }
      : opts.at
        ? { mode: "at" as const, sendAt: opts.at }
        : opts.cron
          ? { mode: "repeat" as const, cronExpression: opts.cron, timezone: opts.timezone as string }
          : undefined;
    const sessionId = opts.session;
    const imagePaths = opts.image ?? [];
    const imageBlocks = imagePaths.length
      ? await Promise.all(
          imagePaths.map(async (path): Promise<ContentBlock> => {
            const asset = await uploadChatImageAsset({
              client,
              spaceId,
              sessionId,
              path,
            });
            return {
              type: "image",
              source: { type: "url", url: asset.publicUrl },
              _meta: {
                filename: basename(path),
                mediaType: asset.mimeType,
                size: asset.size,
                width: asset.width,
                height: asset.height,
                objectKey: asset.objectKey,
              },
            };
          }),
        )
      : [];
    const promptContent: ContentBlock[] = [
      ...(content ? [{ type: "text" as const, text: content }] : []),
      ...imageBlocks,
    ];
    const systemPrompt = opts.systemPrompt ? { path: await resolveSpacePath(spaceId, opts.systemPrompt) } : undefined;
    const result = await client.space(spaceId).prompt({
      ...(opts.note ? { mode: "note" as const } : {}),
      ...(opts.chat ? {
        mode: "chat" as const,
        ...(systemPrompt ? { systemPrompt } : {}),
        ...(opts.systemMessage ? { systemMessage: { content: opts.systemMessage, clearAt: "next_user_message" as const } } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        ...(cacheTtl ? { cacheControl: { type: "ephemeral" as const, ttl: cacheTtl } } : {}),
      } : {}),
      sessionId,
      title: sessionId === opts.session ? opts.title : undefined,
      content: promptContent,
      model: opts.model,
      provider: opts.provider,
      harness: opts.harness,
      thinkingLevel,
      ...(contextWindow ? { contextWindow } : {}),
      ...(opts.compactFirst ? { compactFirst: true } : {}),
      ...(isApprovalMode(opts.approvalMode) ? { approvalMode: opts.approvalMode } : {}),
      ...(opts.serviceTier ? { serviceTier: opts.serviceTier } : {}),
      ...(opts.chat ? {} : { accessMode: opts.readOnly ? "read_only" as const : "full_access" as const }),
      intent: opts.steer ? "steer" : undefined,
      env: parseEnvOptions(opts.env),
      schedule,
      labelRefs: opts.label?.length ? opts.label : undefined,
      ...(opts.reply ? { reply: "prompt" as const } : {}),
    });
    if (result.mode === "held") {
      if (jsonRequested(opts)) return outJson(result);
      const questions = Object.keys(result.ask.questions).map((key) => `${key}=…`).join(" ");
      return ok(`${result.ask.title ?? "A prompt hook asks you first"} — the message is sent once you answer: \`cohub ask answer ${result.askId} ${questions} --session ${result.sessionId}\` (see it with \`cohub ask get ${result.askId} --session ${result.sessionId}\`)`);
    }
    if (result.mode === "immediate" && !jsonRequested(opts)) writeHookSummary(result.turn);
    if (shouldWait && result.mode === "immediate") {
      const json = jsonRequested(opts);
      const waited = await runTurnWait({
        spaceId,
        sessionId: result.session.id,
        turnId: result.turn.id,
        initial: result,
        stream: Boolean(opts.stream),
        timeoutMs,
        abortOnTimeout: Boolean(opts.abortOnTimeout),
        json,
      });
      renderWaitedTurn(waited, {
        stream: Boolean(opts.stream),
        json,
        sendResult: { ...result },
      });
      return;
    }
    if (jsonRequested(opts)) return outJson(result);
    if (result.mode === "immediate") {
      const label = opts.note ? "Note recorded" : opts.reply ? "Prompt sent; the reply will come back to this Chat" : `Prompt sent to ${turnRuntimeLabel(result.turn)}`;
      return ok(`${label} — sessionId: ${result.session.id}, turnId: ${result.turn.id}`);
    }
    if (result.mode === "repeat") return ok(`Prompt scheduled — cronJobId: ${result.cronJobId}, nextRunAt: ${result.nextRunAt}`);
    return ok(`Prompt scheduled — taskRunId: ${result.taskRunId}, scheduledAt: ${result.scheduledAt}`);
  } catch (e: unknown) {
    handleHttp(e, continuationHint(e, opts));
  }
}

function writeHookSummary(turn: SessionTurnRecord): void {
  const runs = readTurnHooksMeta(turn.meta)?.runs.filter((run) => run.status !== "passed") ?? [];
  if (!runs.length) return;
  const items = runs.map((run) => {
    const name = run.path.split("/").at(-1) ?? run.path;
    return run.status === "changed" ? `${name} (${(run.changed ?? []).join(", ")})` : `${name} ${run.status}`;
  });
  process.stderr.write(`  hooks  ${items.join(" · ")}\n`);
}

function turnRuntimeLabel(turn: SessionTurnRecord): string {
  const model = typeof turn.meta?.model === "string" ? turn.meta.model : turn.model;
  const harness = harnessLabel(resolveHarness(turn.meta));
  return model ? `${harness} · ${model}` : harness;
}

function continuationHint(e: unknown, opts: PromptOptions): string | undefined {
  const body = (e as { body?: { code?: unknown; taskRunId?: unknown } }).body;
  if (body?.code === "prompt_blocked") return typeof body.taskRunId === "string" ? `logs: cohub tasks get ${body.taskRunId}` : undefined;
  if (opts.harness || !opts.session) return undefined;
  const code = (e as { code?: unknown }).code;
  if (code === "harness_unavailable") return "Start Cohub Local with `cohub runtime up`, or add --harness cohub to continue in the cloud";
  if (code === "model_unavailable" && opts.model) return "This chat continues on its last harness; add --harness to choose another";
  return undefined;
}


function parseCacheTtl(value: string | undefined): PromptCacheTtl | undefined | null {
  if (value === undefined) return undefined;
  return PROMPT_CACHE_TTLS.find((ttl) => ttl === value.trim()) ?? null;
}

async function runCompletionCommand(command: Command, words: string[], opts: CompletionOptions) {
  const spaceId = await resolveSpace(command, { home: true });
  const content = words.join(" ").trim();
  if (!content && process.stdin.isTTY) {
    return error("Message required", "Pass content args or pipe via stdin");
  }
  let text = content;
  if (!text && !process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    text = Buffer.concat(chunks).toString().trim();
  }
  if (!text) return error("Message required", "Pass content args or pipe via stdin");

  const temperature = opts.temperature !== undefined ? Number(opts.temperature) : undefined;
  if (temperature !== undefined && !Number.isFinite(temperature)) {
    return error("Invalid temperature", "--temperature must be a number");
  }
  const maxTokens = opts.maxTokens !== undefined ? Number(opts.maxTokens) : undefined;
  if (maxTokens !== undefined && (!Number.isFinite(maxTokens) || maxTokens <= 0)) {
    return error("Invalid max tokens", "--max-tokens must be a positive number");
  }
  const requestedThinkingLevel = opts.thinkingLevel?.trim() || undefined;
  const thinkingLevel = isModelThinkingLevel(requestedThinkingLevel) ? requestedThinkingLevel : undefined;
  if (requestedThinkingLevel && !thinkingLevel) {
    return error("Invalid thinking level", `Use ${MODEL_THINKING_LEVELS.join("|")}`);
  }
  const cacheTtl = parseCacheTtl(opts.cacheTtl);
  if (cacheTtl === null) return error("Invalid cache TTL", `Use ${PROMPT_CACHE_TTLS.join("|")}`);

  const client = createClient();
  const input = {
    provider: opts.provider,
    model: opts.model,
    systemPromptPath: opts.systemPrompt === undefined ? undefined : await resolveSpacePath(spaceId, opts.systemPrompt).catch(handleHttp),
    messages: [{ role: "user" as const, content: [{ type: "text" as const, text }] }],
    temperature,
    maxTokens,
    thinkingLevel,
    promptCacheKey: opts.promptCacheKey,
    ...(cacheTtl ? { cacheControl: { type: "ephemeral" as const, ttl: cacheTtl } } : {}),
  };

  try {
    if (opts.stream) {
      const iterator = client.space(spaceId).streamCompletion(input);
      let step = await iterator.next();
      let finalResult: Awaited<ReturnType<ReturnType<typeof client.space>["completion"]>> | null = null;
      while (!step.done) {
        const event = step.value;
        if (event.type === "delta") {
          if (!jsonRequested(opts)) process.stdout.write(event.text);
        } else if (event.type === "thinking_delta" && !jsonRequested(opts)) {
          process.stderr.write(event.text);
        }
        step = await iterator.next();
      }
      finalResult = step.value;
      if (jsonRequested(opts)) return outJson(finalResult);
      process.stdout.write("\n");
      if (finalResult.usage?.totalTokens != null) {
        process.stderr.write(`  tokens: ${finalResult.usage.totalTokens}\n`);
      }
      return;
    }

    const result = await client.space(spaceId).completion(input);
    if (jsonRequested(opts)) return outJson(result);
    const textOut = result.message.content
      .filter((block: ContentBlock): block is Extract<ContentBlock, { type: "text" }> => block.type === "text")
      .map((block: Extract<ContentBlock, { type: "text" }>) => block.text)
      .join("");
    console.log(textOut);
    if (result.usage?.totalTokens != null) {
      process.stderr.write(`\n  tokens: ${result.usage.totalTokens}\n`);
    }
  } catch (e: unknown) {
    handleHttp(e);
  }
}

function withPromptOptions(command: Command): Command {
  return command
    .option("--session <id>", "Target session ID")
    .option("--title <title>", "Title for a newly created session or schedule")
    .option("-m, --model <model>", "Model name; omit to continue the session's")
    .option("-p, --provider <provider>", "Provider name")
    .option("--harness <harness>", `Harness: ${harnessSchema.options.join(", ")}; omit to continue the session's, or cohub`)
    .option("--thinking-level <level>", `Thinking level: ${MODEL_THINKING_LEVELS.join("|")}`)
    .option("--context-window <tokens>", "Context window for this session from this prompt on; capped at the platform value")
    .option("--compact-first", "Compact the session context before this prompt runs")
    .option("--approval-mode <mode>", `Local Harness approval mode: ${APPROVAL_MODES.join("|")}`)
    .option("--service-tier <tier>", "Local Harness service tier, e.g. priority for Codex Fast")
    .option("--read-only", "Use read-only tools")
    .option("--steer", "Run next, after the current turn finishes its running tools")
    .option("--delay-ms <ms>", "Delay sending by milliseconds")
    .option("--at <iso>", "Send once at an ISO 8601 time with timezone")
    .option("--cron <expression>", "Repeat using a 5-field cron expression")
    .option("--timezone <tz>", "IANA timezone for --cron, e.g. Asia/Shanghai")
    .option("--label <ref>", "Attach a label, e.g. Bug or Area/Frontend", collectOption, [])
    .option("--env <key=value>", "Set an environment variable for this turn", collectOption, [])
    .option("--image <path>", "Attach an image", collectOption, [])
    .option("--note", "Record the message without an AI reply")
    .option("--chat", "Chat with the model on Cohub without tools, under the session's system prompt")
    .option("--system-prompt <path>", "With --chat: set the session's system prompt from a Space text file (.md, .markdown, .txt, .prompt)")
    .option("--temperature <n>", "With --chat: sampling temperature for this turn")
    .option("--max-tokens <n>", "With --chat: maximum output tokens for this turn")
    .option("--system-message <text>", "With --chat: a system message for this turn only, kept out of the chat history")
    .option("--cache-ttl <ttl>", `With --chat: prompt cache lifetime for this turn: ${PROMPT_CACHE_TTLS.join("|")}`)
    .option("--reply", "Send the final reply back to the calling Chat and run its Agent")
    .option("--wait", "Wait for the turn to finish and print the final reply")
    .option("--stream", "Stream assistant text while waiting (implies --wait)")
    .option("--timeout <duration>", "Maximum time to wait, e.g. 90s, 10m, 1h (requires --wait or --stream)")
    .option("--abort-on-timeout", "Abort the cloud turn if --timeout is reached")
    .option("--json", "Output as JSON");
}

export function registerPrompt(program: Command): void {
  withPromptOptions(program
    .command("prompt [content...]")
    .description("Send or schedule a prompt in a space"))
    .action((words: string[], opts: PromptOptions) => sendPrompt(program, words, opts));

  program
    .command("completion [content...]")
    .description("Raw LLM completion with full message control")
    .option("-m, --model <model>", "Model name")
    .option("-p, --provider <provider>", "Provider name")
    .option("--system-prompt <path>", "Space-relative system prompt markdown path")
    .option("--stream", "Stream tokens via SSE")
    .option("--temperature <n>", "Sampling temperature")
    .option("--max-tokens <n>", "Maximum output tokens")
    .option("--thinking-level <level>", "Thinking level: off|minimal|low|medium|high|xhigh")
    .option("--prompt-cache-key <key>", "Requests with the same key share prompt cache; defaults to one per user and conversation")
    .option("--cache-ttl <ttl>", `Prompt cache lifetime: ${PROMPT_CACHE_TTLS.join("|")}`)
    .option("--json", "Output as JSON")
    .action((words: string[], opts: CompletionOptions) => runCompletionCommand(program, words, opts));

  registerDecisionCommand(program);
  registerAskCommand(program);
}

export function registerSpaceCreate(
  spacesCmd: Command,
  dependencies: { createClient?: () => CohubHttpClient } = {},
): Command {
  const getClient = dependencies.createClient ?? createClient;
  return spacesCmd
    .command("create")
    .description("Create a new space")
    .requiredOption("-n, --name <name>", "Space name")
    .option("-d, --description <desc>", "Space description")
    .option("--checkpoint <id>", "Create from a checkpoint")
    .option("--image <image>", "Sandbox image: default or game")
    .option("--auto-destroy <mode>", "Sandbox auto destroy mode: idle or never")
    .option("--idle-ttl <seconds>", "Idle auto destroy TTL in seconds, max 2592000 (30d)")
    .option("--spec <spec>", "Sandbox spec: standard, boost, or ultra")
    .option("--json", "Output as JSON")
    .action(async (opts: SpaceCreateOptions) => {
      const client = getClient();
      try {
        const result = await client.spaces.create(buildSpaceCreateInput(opts));
        if (jsonRequested(opts)) return outJson(result);
        ok(`Space created: ${result.space.id}`);
        table([{ ...result.space, taskRunId: result.taskRunId }], [
          { key: "id", label: "ID" },
          { key: "name", label: "Name" },
          { key: "taskRunId", label: "Task" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

function registerUserLabels(program: Command) {
  const labels = program.command("labels").description("Manage personal labels");
  labels.command("ls").description("List personal labels").option("--json", "Output as JSON").action(async (opts: { json?: boolean }) => {
    const client = createClient();
    try {
      const result = await client.user.labels.list();
      const flatten = (items: LabelListItem[], parent = ""): Array<Record<string, unknown>> => items.flatMap((item) => [
        { id: item.id, ref: parent ? `${parent}/${item.name}` : item.name, source: item.source, rank: item.rank },
        ...flatten(item.children ?? [], parent ? `${parent}/${item.name}` : item.name),
      ]);
      const rows = flatten(result.labels);
      if (jsonRequested(opts)) return outJson(rows);
      table(rows, [{ key: "ref", label: "Label" }, { key: "source", label: "Source" }, { key: "rank", label: "Rank" }]);
    } catch (e: unknown) { handleHttp(e); }
  });
  labels.command("create <ref>").description("Create a personal label").action(async (ref: string) => {
    try { await createClient().user.labels.create(ref); ok(`Created label: ${ref}`); } catch (e: unknown) { handleHttp(e); }
  });
  labels.command("rename <ref> <name>").description("Rename a personal label").action(async (ref: string, name: string) => {
    try { await createClient().user.labels.update(ref, { name }); ok(`Renamed label: ${ref}`); } catch (e: unknown) { handleHttp(e); }
  });
  labels.command("rm <ref>").description("Delete a personal label").action(async (ref: string) => {
    try { await createClient().user.labels.delete(ref); ok(`Deleted label: ${ref}`); } catch (e: unknown) { handleHttp(e); }
  });
  labels.command("reorder <refs...>").description("Set personal label order").action(async (refs: string[]) => {
    try { await createClient().user.labels.reorder(refs); ok(`Reordered ${refs.length} label(s)`); } catch (e: unknown) { handleHttp(e); }
  });
}

export function registerSpaceSetup(spacesCmd: Command, deps: { createClient?: typeof createClient } = {}): void {
  spacesCmd
    .command("setup [space]")
    .description("Show cloud sandbox startup scripts, results, and log paths")
    .option("--json", "Output as JSON")
    .action(async (id: string | undefined, opts: { json?: boolean }) => {
      try {
        const spaceId = await resolveSpaceTarget(id?.trim() || explicitSpace(spacesCmd));
        const { sandbox } = await (deps.createClient ?? createClient)().space(spaceId).sandbox.get();
        const setup = sandbox?.meta?.setup ?? null;
        if (jsonRequested(opts)) return outJson({ provider: sandbox?.provider ?? null, setup });
        if (sandbox?.provider === "local") return ok("Setup is disabled for local spaces.");
        if (!setup) return ok("No setup report is available.");
        table([
          { key: "Status", value: setup.status ?? (setup.error || setup.exitCode ? "failed" : "succeeded") },
          { key: "Duration", value: setup.duration || "—" },
          ...(setup.error ? [{ key: "Error", value: setup.error }] : []),
        ], [{ key: "key", label: "Key" }, { key: "value", label: "Value" }]);
        if (setup.steps?.length) table(setup.steps.map((step) => ({
          script: step.path, status: step.status, duration: step.duration || "—", logs: step.logDir,
        })), [
          { key: "script", label: "Script" }, { key: "status", label: "Status" },
          { key: "duration", label: "Duration" }, { key: "logs", label: "Logs" },
        ]);
      } catch (e: unknown) { failSpaceTarget(e); }
    });
}

export function registerSpaces(program: Command): void {
  const spacesCmd = program.command("spaces").description("Space management");
  registerSpaceInvitations(spacesCmd);
  registerUserLabels(program);

  // ── spaces ls ──
  spacesCmd
    .command("ls")
    .alias("list")
    .description("List all spaces")
    .option("--mine", "Only spaces you own")
    .option("--pinned", "Only pinned spaces")
    .option("--archived", "Only archived spaces")
    .option("--json", "Output as JSON")
    .action(async (opts: { mine?: boolean; pinned?: boolean; archived?: boolean; json?: boolean }) => {
      const client = createClient();
      try {
        const items: SpaceRecord[] = [];
        let cursor: string | null = null;
        do {
          const page: SpaceListPage = await client.spaces.list({
            limit: 100,
            cursor,
            filter: opts.archived ? "archived" : opts.pinned ? "pinned" : opts.mine ? "mine" : "all",
          });
          items.push(...page.items);
          cursor = page.pageInfo.nextCursor;
        } while (cursor);
        const filtered = items.filter((item) => {
          if (opts.pinned && !item.isPinned) return false;
          if (opts.archived && !item.isArchived) return false;
          return true;
        });
        if (jsonRequested(opts)) return outJson(filtered);
        table(filtered.map((space) => space.suspendedAt ? { ...space, name: `${space.name ?? space.id} [suspended]` } : space), [
          { key: "id", label: "ID" },
          { key: "name", label: "Name" },
          { key: "description", label: "Description", format: (value) => truncateText(value, SPACE_DESCRIPTION_COLUMN_WIDTH) },
          { key: "isPinned", label: "Pinned" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  for (const archive of [true, false]) {
    spacesCmd
      .command(archive ? "archive <spaces...>" : "unarchive <spaces...>")
      .description(archive ? "Archive spaces in your personal view" : "Restore archived spaces")
      .option("--json", "Output as JSON")
      .action(async (ids: string[], opts: { json?: boolean }) => {
        const client = createClient();
        try {
          const resolvedIds: string[] = [];
          for (const id of ids) resolvedIds.push(await resolveSpaceRef(id));
          const chunks = Array.from({ length: Math.ceil(resolvedIds.length / 200) }, (_, index) => resolvedIds.slice(index * 200, (index + 1) * 200));
          for (const chunk of chunks) await client.user.labels.patchResources(chunk, archive
            ? { addLabelRefs: ["Archived"], removeLabelRefs: ["Pinned"] }
            : { removeLabelRefs: ["Archived"] });
          if (jsonRequested(opts)) return outJson({ ids: resolvedIds, archived: archive });
          ok(`${archive ? "Archived" : "Unarchived"} ${resolvedIds.length} space(s)`);
        } catch (e: unknown) { failSpaceTarget(e); }
      });
  }

  // ── spaces get ──
  spacesCmd
    .command("get [space]")
    .description("Show space details")
    .option("--json", "Output as JSON")
    .action(async (id: string | undefined, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const spaceId = await resolveSpaceTarget(id?.trim() || explicitSpace(spacesCmd));
        const [space, overview] = await Promise.all([
          client.spaces.get(spaceId),
          client.space(spaceId).overview.get().catch(() => null),
        ]);
        if (jsonRequested(opts)) return outJson({ ...space, overview });
        const usage = space.workspaceUsage;
        const storage = usage ? `${usage.bytes === null ? "-" : formatBytes(usage.bytes)} (${usage.status})` : undefined;
        const likeSticker = space.publicProfile?.likeSticker?.url;
        table([{ ...space, storage, likeSticker }], [
          { key: "id", label: "ID" },
          { key: "name", label: "Name" },
          { key: "slug", label: "Slug" },
          { key: "description", label: "Description", format: (value) => truncateText(value, SPACE_DESCRIPTION_COLUMN_WIDTH) },
          { key: "status", label: "Status" },
          { key: "createdAt", label: "Created" },
          ...(storage ? [{ key: "storage", label: "Storage" }] : []),
          ...(likeSticker ? [{ key: "likeSticker", label: "Like sticker" }] : []),
        ]);
        if (overview) printSpaceOverview(overview);
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  // ── spaces create ──
  registerSpaceCreate(spacesCmd);

  // ── spaces update ──
  spacesCmd
    .command("update <space>")
    .description("Update a space")
    .option("--name <name>", "Space name")
    .option("--slug <slug>", "Public space slug")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: SpaceUpdateOptions) => {
      const input = {
        name: opts.name,
        slug: opts.slug,
      };
      if (input.name === undefined && input.slug === undefined) {
        return error("Nothing to update", "Pass --name or --slug.");
      }

      const client = createClient();
      try {
        const spaceId = await resolveSpaceRef(id);
        const result = await client.space(spaceId).update(input);
        if (jsonRequested(opts)) return outJson(result);
        ok("Space updated");
        table([result.space], [
          { key: "id", label: "ID" },
          { key: "name", label: "Name" },
          { key: "slug", label: "Slug" },
        ]);
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  // ── spaces rename ──
  spacesCmd
    .command("rename <space> <name>")
    .description("Rename a space")
    .action(async (id: string, name: string) => {
      const client = createClient();
      try {
        const spaceId = await resolveSpaceRef(id);
        await client.space(spaceId).rename(name);
        ok(`Space renamed to "${name}"`);
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  // ── spaces avatar ──
  spacesCmd
    .command("avatar <path>")
    .description("Upload the space avatar")
    .option("--json", "Output as JSON")
    .action(async (path: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const asset = await uploadAvatarAsset({ client, purpose: "space_avatar", spaceId, path });
        const result = await client.space(spaceId).profile({ avatarUrl: asset.publicUrl });
        if (jsonRequested(opts)) return outJson({ ...result, asset });
        ok("Space avatar updated");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  // ── spaces like-sticker ──
  spacesCmd
    .command("like-sticker [path]")
    .description("Set the image that replaces the heart on the space's published Apps")
    .option("--clear", "Restore the default heart")
    .option("--json", "Output as JSON")
    .action(async (path: string | undefined, opts: { clear?: boolean; json?: boolean }) => {
      if (Boolean(path) === Boolean(opts.clear)) return error("Pass an image path or --clear");
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const asset = path ? await uploadLikeStickerAsset({ client, spaceId, path }) : null;
        const result = await client.space(spaceId).profile({ likeSticker: asset ? { url: asset.publicUrl } : null });
        if (jsonRequested(opts)) return outJson({ ...result, ...(asset ? { asset } : {}) });
        ok(asset ? "Like sticker updated" : "Like sticker cleared");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  registerSpaceSetup(spacesCmd);

  // ── spaces config ──
  spacesCmd
    .command("config <space>")
    .description("Show or update space configuration")
    .option("--auto-destroy <mode>", "Sandbox auto destroy mode: idle or never")
    .option("--idle-ttl <seconds>", "Idle auto destroy TTL in seconds, max 2592000 (30d)")
    .option("--spec <spec>", "Sandbox spec: standard, boost, ultra, or auto")
    .option("--image <image>", "Sandbox image: default, game, or auto")
    .option("--guest-app <app>", "Published public App shown to visitors without access: id, slug, or none")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { autoDestroy?: string; idleTtl?: string; spec?: string; image?: string; guestApp?: string; json?: boolean }) => {
      const client = createClient();
      try {
        const autoDestroy = parseAutoDestroy(opts);
        const spec = opts.spec === "auto" ? null : parseSandboxSpec(opts.spec);
        const image = opts.image === "auto" ? null : opts.image ? parseChoice(opts.image, "sandbox image", ["default", "game"] as const) : undefined;
        const spaceId = await resolveSpaceRef(id);
        const guest = opts.guestApp === undefined ? undefined : await resolveGuestApp(client, spaceId, opts.guestApp);
        const sandboxChanged = Boolean(autoDestroy) || spec !== undefined || image !== undefined;
        if (sandboxChanged || guest !== undefined) {
          const result = await client.space(spaceId).updateConfig({
            ...(sandboxChanged ? { sandbox: { ...(autoDestroy ? { autoDestroy } : {}), ...(spec !== undefined ? { spec } : {}), ...(image !== undefined ? { image } : {}) } } : {}),
            ...(guest !== undefined ? { guest } : {}),
          });
          if (jsonRequested(opts)) return outJson(result);
          ok(`Space config updated${autoDestroy ? ` — sandbox auto destroy: ${formatAutoDestroy(autoDestroy)}` : ""}${spec ? ` — sandbox spec: ${spec}` : ""}${result.sandbox?.pendingRestart ? " — restart the sandbox to apply" : ""}`);
          return;
        }
        const result = await client.space(spaceId).getConfig();
        if (jsonRequested(opts)) return outJson(result);
        table([
          { key: "sandbox.autoDestroy", value: formatAutoDestroy(result.config.sandbox.autoDestroy) },
          { key: "sandbox.image", value: result.config.sandbox.image ?? "default" },
          { key: "sandbox.imageSource", value: result.config.sandbox.preferences?.origins.image ?? "platform" },
          { key: "sandbox.specSource", value: result.config.sandbox.preferences?.origins.spec ?? "platform" },
          { key: "sandbox.warnings", value: result.config.sandbox.preferences?.warnings.join(", ") || "—" },
          { key: "sandbox.pendingRestart", value: String(result.config.sandbox.preferences?.pendingRestart ?? false) },
          { key: "sandbox.spec", value: result.config.sandbox.spec ?? "standard" },
          { key: "sandbox.appliedSpec", value: result.config.sandbox.appliedSpec ?? "—" },
          { key: "sandbox.allowedSpec", value: result.config.sandbox.allowedSpec ?? "standard" },
          { key: "guest.appId", value: result.config.guest?.appId ?? "default" },
        ], [
          { key: "key", label: "Key" },
          { key: "value", label: "Value" },
        ]);
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  // ── spaces prompt ──
  withPromptOptions(spacesCmd
    .command("prompt [content...]", { hidden: true })
    .alias("send")
    .description("Send or schedule a prompt in the target space"))
    .action((words: string[], opts: PromptOptions) => sendPrompt(spacesCmd, words, opts));

  // ── spaces completion ──
  spacesCmd
    .command("completion [content...]")
    .description("Raw LLM completion with full message control")
    .option("-m, --model <model>", "Model name")
    .option("-p, --provider <provider>", "Provider name")
    .option("--system-prompt <path>", "Space-relative system prompt markdown path")
    .option("--stream", "Stream tokens via SSE")
    .option("--temperature <n>", "Sampling temperature")
    .option("--max-tokens <n>", "Maximum output tokens")
    .option("--thinking-level <level>", "Thinking level: off|minimal|low|medium|high|xhigh")
    .option("--prompt-cache-key <key>", "Requests with the same key share prompt cache; defaults to one per user and conversation")
    .option("--cache-ttl <ttl>", `Prompt cache lifetime: ${PROMPT_CACHE_TTLS.join("|")}`)
    .option("--json", "Output as JSON")
    .action((words: string[], opts: CompletionOptions) => runCompletionCommand(spacesCmd, words, opts));

  registerDecisionCommand(spacesCmd);
  registerAskCommand(spacesCmd);

  // ── spaces files ──
  registerFiles(spacesCmd);
  registerSpaceDisplays(spacesCmd);

  // ── spaces sessions ──
  registerSessions(spacesCmd);

  // ── spaces turns ──
  registerSpaceTurns(spacesCmd);

  // ── spaces members ──
  registerMembers(spacesCmd);

  // ── spaces access ──
  registerAccess(spacesCmd);
  registerAppAccess(spacesCmd);

  // ── spaces checkpoints ──
  registerCheckpoints(spacesCmd);

  // ── spaces mods ──
  registerMods(spacesCmd);

  // ── spaces labels ──
  registerLabels(spacesCmd);

  // ── spaces webhooks ──
  registerSpaceWebhooks(spacesCmd);
  registerSpaceEnv(spacesCmd);
  registerSpaceChannels(spacesCmd);

  // ── spaces pin / unpin (user-scope label convenience) ──
  spacesCmd
    .command("pin <space>")
    .description("Pin a space (add the Pinned user label)")
    .action(async (id: string) => {
      const client = createClient();
      try {
        const spaceId = await resolveSpaceRef(id);
        await client.user.labels.patchResourceLabels("space", spaceId, { addLabelRefs: ["Pinned"] });
        ok("Space pinned");
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  spacesCmd
    .command("unpin <space>")
    .description("Unpin a space (remove the Pinned user label)")
    .action(async (id: string) => {
      const client = createClient();
      try {
        const spaceId = await resolveSpaceRef(id);
        await client.user.labels.patchResourceLabels("space", spaceId, { removeLabelRefs: ["Pinned"] });
        ok("Space unpinned");
      } catch (e: unknown) {
        failSpaceTarget(e);
      }
    });

  // ── spaces commerce ──
  registerSpaceCommerce(spacesCmd);

  // ── spaces activity ──
  registerSpaceWallet(spacesCmd);
  registerSpaceActivity(spacesCmd);

  // ── spaces usage ──
  spacesCmd
    .command("usage [days]")
    .description("Space usage statistics (default: 30 days)")
    .option("--json", "Output as JSON")
    .action(async (days: string | undefined, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const usage = await client.space(spaceId).usage.get(parseInteger(days ?? "30", "days", { min: 1 }));
        if (jsonRequested(opts)) return outJson(usage);
        console.log("\n  Summary:");
        table([usage.totals], [
          { key: "totalTokens", label: "Tokens" },
          ...(usage.totals.costTotal ? [{ key: "costTotal", label: "Cost ($)" }] : []),
          { key: "requestCount", label: "Requests" },
          { key: "successCount", label: "Success" },
          { key: "errorCount", label: "Errors" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

function flattenLabels(items: LabelListItem[], prefix = ""): Array<LabelListItem & { path: string }> {
  return items.flatMap((label) => {
    const path = prefix ? `${prefix}/${label.name}` : label.name;
    return [{ ...label, path }, ...flattenLabels(label.children ?? [], path)];
  });
}

function parseLabelResourceType(value: string): LabelResourceType {
  return parseChoice(value, "resource type", LABEL_RESOURCE_TYPES);
}

function parseLabelRefs(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function registerLabels(spacesCmd: Command): void {
  const labelsCmd = spacesCmd
    .command("labels")
    .description("Manage labels")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  labelsCmd
    .command("ls")
    .alias("list")
    .description("List labels")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.list();
        if (jsonRequested(opts)) return outJson(result);
        table(flattenLabels(result.labels), [
          { key: "path", label: "Label" },
          { key: "rank", label: "Rank" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("create <labelRef>")
    .description("Create a label")
    .option("--json", "Output as JSON")
    .action(async (labelRef: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.create(labelRef);
        if (jsonRequested(opts)) return outJson(result);
        ok("Label created");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("update <labelRef>")
    .description("Update a label")
    .option("--name <name>", "Label name")
    .option("--parent <ref>", "Parent label; use null for root")
    .option("--rank <n>", "Sort rank")
    .option("--json", "Output as JSON")
    .action(async (labelRef: string, opts: { name?: string; parent?: string; rank?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.update(labelRef, {
          name: opts.name,
          parentRef: opts.parent === undefined ? undefined : opts.parent === "null" ? null : opts.parent,
          rank: opts.rank === undefined ? undefined : parseInteger(opts.rank, "rank", { min: -1_000_000, max: 1_000_000 }),
        });
        if (jsonRequested(opts)) return outJson(result);
        ok("Label updated");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("rm <labelRef>")
    .alias("delete")
    .description("Delete a label")
    .action(async (labelRef: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        await client.space(spaceId).labels.delete(labelRef);
        ok("Label deleted");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("reorder <labelRefs...>")
    .description("Reorder labels")
    .option("--json", "Output as JSON")
    .action(async (labelRefs: string[], opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.reorder(labelRefs);
        if (jsonRequested(opts)) return outJson(result);
        ok("Labels reordered");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("items <labelRef>")
    .description("List label items")
    .option("--limit <n>", "Page size")
    .option("--cursor <cursor>", "Page cursor")
    .option("--json", "Output as JSON")
    .action(async (labelRef: string, opts: { limit?: string; cursor?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.listItems(labelRef, {
          limit: opts.limit ? parseInteger(opts.limit, "limit", { min: 1 }) : undefined,
          cursor: opts.cursor,
        });
        if (jsonRequested(opts)) return outJson(result);
        table(result.items, [
          { key: "id", label: "ID" },
          { key: "resourceType", label: "Type" },
          { key: "resourceRef", label: "Resource" },
          { key: "rank", label: "Rank" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("attach <labelRef> <resourceType> <resourceRef>")
    .description("Attach a label")
    .option("--json", "Output as JSON")
    .action(async (labelRef: string, resourceType: string, resourceRef: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.attach(labelRef, { resourceType: parseLabelResourceType(resourceType), resourceRef });
        if (jsonRequested(opts)) return outJson(result);
        ok("Label attached");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("detach <labelRef> <resourceType> <resourceRef>")
    .description("Detach a label")
    .action(async (labelRef: string, resourceType: string, resourceRef: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        await client.space(spaceId).labels.detach(labelRef, { resourceType: parseLabelResourceType(resourceType), resourceRef });
        ok("Label detached");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("patch <resourceType> <resourceRef>")
    .description("Patch resource labels")
    .option("--add <refs>", "Comma-separated label refs to add")
    .option("--remove <refs>", "Comma-separated label refs to remove")
    .option("--json", "Output as JSON")
    .action(async (resourceType: string, resourceRef: string, opts: { add?: string; remove?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).labels.patchResourceLabels(parseLabelResourceType(resourceType), resourceRef, {
          addLabelRefs: parseLabelRefs(opts.add),
          removeLabelRefs: parseLabelRefs(opts.remove),
        });
        if (jsonRequested(opts)) return outJson(result);
        ok("Resource labels patched");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  labelsCmd
    .command("set <resourceType> <resourceRef> [labelRefs...]")
    .description("Set resource labels")
    .option("--labels <refs>", "Comma-separated label refs")
    .option("--json", "Output as JSON")
    .action(async (resourceType: string, resourceRef: string, labelRefs: string[], opts: { labels?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const refs = [...parseLabelRefs(opts.labels), ...labelRefs];
        const result = await client.space(spaceId).labels.setResourceLabels(parseLabelResourceType(resourceType), resourceRef, refs);
        if (jsonRequested(opts)) return outJson(result);
        ok("Resource labels updated");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

function registerMods(spacesCmd: Command): void {
  const modsCmd = spacesCmd
    .command("mods")
    .description("Manage space mods")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  modsCmd
    .command("ls")
    .alias("list")
    .description("List mods")
    .option("--json", "Output as JSON")
    .action(async (opts: ModOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).mods.list();
        if (jsonRequested(opts)) return outJson(result.items);
        table(result.items, [
          { key: "id", label: "ID" },
          { key: "modSpaceName", label: "Name" },
          { key: "mountPath", label: "Mount" },
          { key: "enabled", label: "On" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  modsCmd
    .command("add <modSpaceId>")
    .description("Add a mod")
    .option("--name <name>", "Display name")
    .option("--slug <slug>", "Mount slug")
    .option("-y, --yes", "Confirm sandbox restart")
    .option("--json", "Output as JSON")
    .action(async (modSpaceId: string, opts: ModOptions) => {
      await confirmRestart(opts);
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).mods.create({ modSpaceId, name: opts.name, mountSlug: opts.slug });
        if (jsonRequested(opts)) return outJson(result);
        ok(`Mod added — ${result.item.mountPath}; sandbox restarting`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  modsCmd
    .command("enable <modId>")
    .description("Enable a mod")
    .option("-y, --yes", "Confirm sandbox restart")
    .option("--json", "Output as JSON")
    .action(async (modId: string, opts: ModOptions) => {
      await confirmRestart(opts);
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).mods.update(modId, { enabled: true });
        if (jsonRequested(opts)) return outJson(result);
        ok("Mod enabled; sandbox restarting");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  modsCmd
    .command("disable <modId>")
    .description("Disable a mod")
    .option("-y, --yes", "Confirm sandbox restart")
    .option("--json", "Output as JSON")
    .action(async (modId: string, opts: ModOptions) => {
      await confirmRestart(opts);
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).mods.update(modId, { enabled: false });
        if (jsonRequested(opts)) return outJson(result);
        ok("Mod disabled; sandbox restarting");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  modsCmd
    .command("rm <modId>")
    .alias("remove")
    .description("Remove a mod")
    .option("-y, --yes", "Confirm sandbox restart")
    .option("--json", "Output as JSON")
    .action(async (modId: string, opts: ModOptions) => {
      await confirmRestart(opts);
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).mods.remove(modId);
        if (jsonRequested(opts)) return outJson(result);
        ok("Mod removed; sandbox restarting");
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── File operations ──

type DiffFileLike = {
  path: string;
  oldPath?: string | null;
  status?: string | null;
  kind: string;
  binary?: boolean;
  asset?: boolean;
  additions?: number | null;
  deletions?: number | null;
  oldSize?: number | null;
  newSize?: number | null;
  truncated?: boolean;
  lines: Array<{ type: string; text: string }>;
};

type DiffSummaryLike = {
  files: Array<{
    status: string;
    path: string;
    oldPath?: string | null;
    additions: number | null;
    deletions: number | null;
    binary: boolean;
    asset: boolean;
  }>;
  truncated: boolean;
  incomplete?: boolean;
  stats?: {
    changedFileCount: number;
    additions: number;
    deletions: number;
  };
};

function formatDiffBytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value >= 10 * 1024 ? 0 : 1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function printDiffFile(file: DiffFileLike): void {
  if (file.kind !== "text") {
    const size =
      file.oldSize !== undefined || file.newSize !== undefined
        ? `  (${formatDiffBytes(file.oldSize)} → ${formatDiffBytes(file.newSize)})`
        : "";
    console.log(`${file.status ?? "?"}  ${file.path}  (${file.kind})${size}`);
    return;
  }
  if (file.lines.length === 0) {
    console.log(`${file.status ?? "?"}  ${file.path}  (no textual changes)`);
    return;
  }
  for (const line of file.lines) {
    if (line.type === "add") console.log(`+${line.text}`);
    else if (line.type === "del") console.log(`-${line.text}`);
    else if (line.type === "hunk") console.log(line.text);
    else if (line.type === "meta") continue;
    else console.log(` ${line.text}`);
  }
  if (file.truncated) console.log("  … truncated");
}

function printDiffSummary(
  summary: DiffSummaryLike,
  options?: { emptyLabel?: string; footer?: string | null },
): void {
  if (summary.files.length === 0) {
    console.log(options?.emptyLabel ?? "  (no changes)");
    return;
  }
  if (summary.stats) {
    const parts = [`${summary.stats.changedFileCount} file(s)`];
    if (summary.stats.additions > 0) parts.push(`+${summary.stats.additions}`);
    if (summary.stats.deletions > 0) parts.push(`-${summary.stats.deletions}`);
    console.log(`  ${parts.join(" · ")}`);
  }
  table(
    summary.files.map((file) => ({
      status: file.status,
      path: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path,
      plus: file.additions ?? (file.binary || file.asset ? "-" : "0"),
      minus: file.deletions ?? (file.binary || file.asset ? "-" : "0"),
    })),
    [
      { key: "status", label: "St" },
      { key: "path", label: "Path" },
      { key: "plus", label: "+" },
      { key: "minus", label: "-" },
    ],
  );
  if (options?.footer) console.log(options.footer);
  else if (summary.incomplete) console.log("  … partial scan");
  else if (summary.truncated) console.log("  … truncated");
}

function registerFiles(spacesCmd: Command): void {
  const filesCmd = spacesCmd
    .command("files")
    .description("File operations")
    .addHelpText("after", `
Paths are relative to the current directory when it is inside the Space's workspace
(/workspace in its sandbox, or a Runtime directory); an omitted path is the Space root.
Paths in output, such as ls --json, are from the Space root: pass one back as
/workspace/<path> to mean the same file from any directory.`)
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  filesCmd
    .command("ls [path]")
    .alias("list")
    .description("List directory tree")
    .option("--json", "Output as JSON")
    .action(async (path: string | undefined, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const tree = await client.space(spaceId).files.list(path === undefined ? "" : await resolveSpacePath(spaceId, path));
        if (jsonRequested(opts)) return outJson(tree);
        if (tree.entries.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(tree.entries, [
          { key: "name", label: "Name" },
          { key: "type", label: "Type" },
          { key: "size", label: "Size" },
          { key: "mtimeMs", label: "Modified", format: formatEpochMs },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  registerSpaceFileTransfer(filesCmd, spacesCmd);

  filesCmd
    .command("write <path>")
    .description("Write file content")
    .option("-c, --content <text>", "File content")
    .option("-e, --encoding <enc>", "Encoding (utf-8 or base64)", "utf-8")
    .option("--exclusive", "Fail if the file already exists")
    .action(async (path: string, opts: { content?: string; encoding?: string; exclusive?: boolean }) => {
      let content = opts.content ?? "";
      if (!content && !process.stdin.isTTY) {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        content = Buffer.concat(chunks).toString();
      }
      if (!content) return error("No content provided", "Use -c or pipe via stdin");

      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).files.write({
          path: await resolveSpacePath(spaceId, path),
          content,
          encoding: opts.encoding as "utf-8" | "base64",
          exclusive: opts.exclusive,
        });
        ok(`Written ${result.size} bytes to ${result.path}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  filesCmd
    .command("upload <paths...>")
    .description("Upload local files; directory contents land under the target dir")
    .option("--dir <path>", "Target directory in the space")
    .option("--json", "Output as JSON")
    .action((paths: string[], opts: UploadOptions) => uploadFiles(spacesCmd, paths, opts));

  filesCmd
    .command("mkdir <path>")
    .description("Create a directory")
    .action(async (path: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const dir = await resolveSpacePath(spaceId, path);
        await client.space(spaceId).files.createDir(dir);
        ok(`Directory created: ${dir}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  filesCmd
    .command("rm <path>")
    .description("Delete a file or directory")
    .option("-r, --recursive", "Delete recursively")
    .action(async (path: string, opts: { recursive?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const target = await resolveSpacePath(spaceId, path);
        await client.space(spaceId).files.delete(target, opts.recursive ?? false);
        ok(`Deleted: ${target}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  filesCmd
    .command("mv <from> <to>")
    .description("Move or rename")
    .action(async (from: string, to: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const fromPath = await resolveSpacePath(spaceId, from);
        const toPath = await resolveSpacePath(spaceId, to);
        await client.space(spaceId).files.move({ fromPath, toPath });
        ok(`Moved: ${fromPath} → ${toPath}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  filesCmd
    .command("diff [path]")
    .description("Show pending workspace changes vs last checkpoint")
    .option("--json", "Output as JSON")
    .action(async (path: string | undefined, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        if (path) {
          const file = await client.space(spaceId).files.diffFile(await resolveSpacePath(spaceId, path));
          if (jsonRequested(opts)) return outJson(file);
          printDiffFile(file);
          return;
        }
        const summary = await client.space(spaceId).files.diff();
        if (jsonRequested(opts)) return outJson(summary);
        printDiffSummary(summary, {
          emptyLabel: "  (no pending changes)",
          footer: summary.incomplete
            ? "  … partial scan"
            : summary.truncated
              ? "  … truncated"
              : null,
        });
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── Session operations ──

type SessionCreateOptions = {
  creationKey?: string;
  label?: string[];
  image?: string[];
  json?: boolean;
};

type TailSession = {
  on(event: "turn.patch" | "turn.finalized" | "turn.error", handler: (event: { payload?: Record<string, unknown> }) => void): unknown;
};

type TailClient = {
  disconnect(): Promise<void>;
};

export function attachSessionTail(
  client: TailClient,
  session: TailSession,
  options: {
    json: boolean;
    stdout?: { write(chunk: string): unknown };
    stderr?: { write(chunk: string): unknown };
    exit?: (code: number) => void;
  },
): void {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  // process.exit drops pending pipe writes; the empty write's callback runs once earlier records are flushed.
  const exit = options.exit ?? ((code: number) => process.stdout.write("", () => process.exit(code)));
  let exiting = false;
  const finish = async (code: number) => {
    if (exiting) return;
    exiting = true;
    await client.disconnect().catch(() => undefined);
    exit(code);
  };

  if (!options.json) stdout.write("  Listening for events...\n\n");

  let lastAppendPath: string | null = null;
  session.on("turn.patch", (e: { payload?: Record<string, unknown> }) => {
    if (options.json) {
      stdout.write(`${JSON.stringify(e)}\n`);
      return;
    }
    const ops = e.payload?.ops as Array<{ o?: string; p?: string; v?: unknown }> | undefined;
    for (const op of ops ?? []) {
      if (op.o === "append" && typeof op.v === "string" && op.p?.endsWith("/text")) {
        lastAppendPath = op.p;
        stdout.write(op.v);
        continue;
      }
      if (op.o === "append" && typeof op.p === "string") {
        lastAppendPath = op.p;
        continue;
      }
      if (!op.o && !op.p && typeof op.v === "string" && lastAppendPath?.endsWith("/text")) {
        stdout.write(op.v);
      }
    }
  });

  session.on("turn.finalized", () => {
    if (!options.json) stdout.write("\n\n  ✓ Done\n");
    void finish(0);
  });

  session.on("turn.error", (e: unknown) => {
    stderr.write("\n  ✗ Error\n");
    if (options.json) stderr.write(`${JSON.stringify(e)}\n`);
    void finish(1);
  });
}

function registerSessions(spacesCmd: Command): void {
  const sessionsCmd = spacesCmd
    .command("sessions")
    .description("Browse sessions and turns")
    .hook("preAction", async (_command, action) => {
      if (action.name() === "pin" || action.name() === "unpin") return;
      await resolveSpace(spacesCmd);
    });

  sessionsCmd
    .command("ls")
    .alias("list")
    .description("List sessions (archived sessions are hidden by default)")
    .option("--archived", "List only archived sessions")
    .option("--all", "Include archived sessions")
    .option("--json", "Output as JSON")
    .action(async (opts: { archived?: boolean; all?: boolean; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).sessions.list({ archived: sessionArchiveFilter(opts) });
        if (jsonRequested(opts)) return outJson(result);
        if (result.sessions.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.sessions, [
          { key: "id", label: "ID" },
          { key: "title", label: "Title" },
          SESSION_INITIATOR_COLUMN,
          SESSION_STATUS_COLUMN,
          { key: "totalMessages", label: "Messages" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  sessionsCmd
    .command("create [title]")
    .description("Create a session")
    .option("--creation-key <key>", "Fail if you already created a session with this key in the Space")
    .option("--label <ref>", "Attach a label, e.g. Bug or Area/Frontend", collectOption, [])
    .option("--json", "Output as JSON")
    .action(async (title: string | undefined, opts: SessionCreateOptions) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).sessions.create({
          title,
          creationKey: opts.creationKey,
          labelRefs: opts.label?.length ? opts.label : undefined,
        });
        if (jsonRequested(opts)) return outJson(result);
        ok(`Session created: ${result.session.id}`);
        table([result.session], [
          { key: "id", label: "ID" },
          { key: "title", label: "Title" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  sessionsCmd
    .command("get <id>")
    .description("Session details")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(id).get();
        if (jsonRequested(opts)) return outJson(result);
        table([result.session], [
          { key: "id", label: "ID" },
          { key: "title", label: "Title" },
          SESSION_INITIATOR_COLUMN,
          SESSION_STATUS_COLUMN,
          { key: "totalMessages", label: "Messages" },
          { key: "totalToolCalls", label: "Tool Calls" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  sessionsCmd
    .command("stats <id>")
    .description("Session statistics for settled turns (including separate inherited history)")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const { stats } = await createClient().space(spaceId).session(id).stats();
        if (jsonRequested(opts)) return outJson({ stats });
        const own = stats.own;
        const rows = [
          { metric: "Turns", value: own.turns },
          { metric: "Model calls", value: own.calls },
          { metric: "Tool calls", value: own.toolCalls },
          { metric: "Compactions", value: own.compactions },
          { metric: "Tokens", value: own.usage?.totalTokens },
          { metric: "Execution time (ms)", value: own.elapsedMs },
          { metric: "Model time (ms)", value: own.modelMs == null ? null : Math.round(own.modelMs) },
          { metric: "Tool time (ms)", value: own.toolMs == null ? null : Math.round(own.toolMs) },
          { metric: "Model + other (ms)", value: own.unsplitMs == null || own.unsplitMs === 0 ? null : Math.round(own.unsplitMs) },
          { metric: "Model cost (USD)", value: own.modelCostUsd },
          { metric: "Media generations", value: own.generations || null },
          { metric: "Failed generations", value: own.generationFailures || null },
          { metric: "Content generation cost (USD)", value: own.generationCostUsd },
          { metric: "Hook runs", value: own.hookRuns || null },
          { metric: "Hook time (ms)", value: own.hookMs == null ? null : Math.round(own.hookMs) },
          { metric: "Hook failures", value: own.hookFailures || null },
          { metric: "Blocked prompts", value: own.hookBlocks || null },
          { metric: "Inherited turns", value: stats.inherited.turns },
        ].filter((row) => row.value != null);
        table(rows, [{ key: "metric", label: "Metric" }, { key: "value", label: "Value" }]);
        if (own.partial) console.log("Some execution details were not recorded.");
      } catch (e: unknown) { handleHttp(e); }
    });

  sessionsCmd
    .command("files <id>")
    .description("List Space files changed by a session")
    .option("--limit <n>", "Maximum files to list; the server caps it", "200")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { limit: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const limit = Number.parseInt(opts.limit, 10);
      if (!Number.isInteger(limit) || limit < 1) {
        return error("Invalid limit", "--limit must be a positive integer");
      }
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(id).files({ limit });
        if (jsonRequested(opts)) return outJson(result);
        if (result.files.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.files.map((file) => ({
          path: file.path,
          change: file.lastKind,
          count: file.changeCount,
          turn: file.lastTurnSequence,
          changedAt: file.lastChangedAt,
        })), [
          { key: "path", label: "Path" },
          { key: "change", label: "Change" },
          { key: "count", label: "Count" },
          { key: "turn", label: "Turn" },
          { key: "changedAt", label: "Changed" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  sessionsCmd
    .command("hook-settings <id>")
    .description("Show your chat's hook state, preferences and sources as JSON")
    .option("--clear <revision>", "Forget one saved state using its current revision")
    .action(async (id: string, opts: { clear?: string }) => {
      const session = createClient().space(await resolveSpace(spacesCmd)).session(id);
      try {
        if (opts.clear !== undefined) return outJson(await session.clearHookState(opts.clear));
        outJson(await session.hookSettings());
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  sessionsCmd
    .command("rename <id> <name>")
    .description("Rename a session")
    .action(async (id: string, name: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        await client.space(spaceId).session(id).rename(name);
        ok(`Session renamed to "${name}"`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  for (const archived of [true, false]) {
    const verb = archived ? "archive" : "unarchive";
    const done = archived ? "archived" : "restored";
    sessionsCmd
      .command(`${verb} <ids...>`)
      .description(archived
        ? "Archive sessions for every member; a new message restores them"
        : "Restore archived sessions to the active list")
      .option("--json", "Output as JSON")
      .action(async (ids: string[], opts: { json?: boolean }) => {
        const spaceId = await resolveSpace(spacesCmd);
        const client = createClient();
        const sessions: unknown[] = [];
        for (const id of ids) {
          try {
            const session = client.space(spaceId).session(id.trim());
            sessions.push((await (archived ? session.archive() : session.unarchive())).session);
          } catch (e: unknown) {
            if (sessions.length > 0) process.stderr.write(`\n  ${sessions.length} of ${ids.length} sessions ${done} before ${id}\n`);
            handleHttp(e);
          }
        }
        if (jsonRequested(opts)) return outJson({ sessions });
        ok(ids.length === 1 ? `Session ${done}` : `${ids.length} sessions ${done}`);
      });
  }

  for (const pinned of [true, false]) {
    sessionsCmd
      .command(`${pinned ? "pin" : "unpin"} <ids...>`)
      .description(pinned
        ? "Pin sessions to the top of your Chats (only for you)"
        : "Unpin sessions from the top of your Chats")
      .action(async (ids: string[]) => {
        const client = createClient();
        let done = 0;
        for (const id of ids) {
          try {
            await client.user.pins.setSession(id.trim(), pinned);
            done += 1;
          } catch (e: unknown) {
            if (done > 0) process.stderr.write(`\n  ${done} of ${ids.length} sessions ${pinned ? "pinned" : "unpinned"} before ${id}\n`);
            handleHttp(e);
          }
        }
        ok(ids.length === 1 ? `Session ${pinned ? "pinned" : "unpinned"}` : `${ids.length} sessions ${pinned ? "pinned" : "unpinned"}`);
      });
  }

  // ── sessions tail ──
  sessionsCmd
    .command("tail <id>")
    .description("Stream realtime session events")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createRealtimeClient();
      const session = client.space(spaceId).session(id);

      process.once("SIGINT", () => void client.disconnect().catch(() => undefined).finally(() => process.exit(130)));
      attachSessionTail(client, session, { json: jsonRequested(opts) });
    });

  // ── sessions turns ──
  registerTurns(sessionsCmd);
  registerApprovals(sessionsCmd, spacesCmd);

  // ── sessions access ──
  registerSessionAccess(sessionsCmd);
}

// ── Turn operations ──

function registerTurns(sessionsCmd: Command): void {
  const turnsCmd = sessionsCmd.command("turns").description("Inspect session turns");

  turnsCmd
    .command("ls <sessionId>")
    .alias("list")
    .description("List recent turns")
    .option("--cursor <sequence>", "Turn sequence cursor")
    .option("--direction <older|newer>", "Page direction", "older")
    .option("--limit <n>", "Page size", "30")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, opts: { cursor?: string; direction?: string; limit?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).turns.listPaginated({
          cursor: opts.cursor === undefined ? undefined : parseInteger(opts.cursor, "cursor", { min: 0 }),
          direction: parseChoice(opts.direction ?? "older", "direction", ["older", "newer"] as const),
          limit: parseInteger(opts.limit ?? "30", "limit", { min: 1, max: 100 }),
        });
        if (jsonRequested(opts)) return outJson(result);
        if (result.turns.length === 0) return console.log("  No turns found");
        table(result.turns, [
          { key: "sequence", label: "Seq" },
          { key: "id", label: "ID" },
          { key: "status", label: "Status" },
          turnUserColumn("userText"),
          excerptColumn("assistantText", "Assistant"),
          { key: "updatedAt", label: "Updated" },
        ]);
        if (result.hasMore) console.log(`\n  More turns available — next cursor: ${result.nextCursor}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("get <sessionId> <turnId>")
    .description("Show turn details")
    .option("--sent", "Show the prompt as sent, after prompt hooks changed it")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { json?: boolean; sent?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).turns.get(turnId);
        if (jsonRequested(opts)) return outJson(result);
        table([result.turn], [
          { key: "sequence", label: "Seq" },
          { key: "id", label: "ID" },
          { key: "status", label: "Status" },
          { key: "provider", label: "Provider" },
          { key: "model", label: "Model" },
          { key: "stopReason", label: "Stop" },
          { key: "errorMessage", label: "Error" },
        ]);
        if (result.turn.summary?.reason === "billing") console.log("\nStopped: insufficient balance. Manage billing at your Cohub account settings.");
        const origin = readSessionTurnOrigin(result.turn.meta, spaceId);
        if (origin) console.log(`\nOrigin (${origin.kind}): space=${origin.spaceId} session=${origin.sessionId} turn=${origin.turnId}${origin.toolCallId ? ` toolCall=${origin.toolCallId}` : ""}`);
        const sent = readSentTurns(result.turn.meta);
        if (sent.length > 0) {
          console.log(`\nSent (${sent.length}):`);
          for (const ref of sent) console.log(`  ${ref.spaceId ? `space=${ref.spaceId} ` : ""}session=${ref.sessionId} turn=${ref.turnId}${ref.toolCallId ? ` toolCall=${ref.toolCallId}` : ""}`);
        }
        const hooks = readTurnHooksMeta(result.turn.meta);
        if (hooks) {
          console.log(`\nHooks (${hooks.runs.length}, ${hooks.durationMs}ms):`);
          for (const run of hooks.runs) console.log(`  ${run.path}  ${run.status}${run.changed?.length ? ` (${run.changed.join(", ")})` : ""}  ${run.durationMs}ms${run.error ? `  ${run.error}` : ""}`);
          if (hooks.taskRunId) console.log(`  logs: cohub tasks get ${hooks.taskRunId}`);
        }
        if (result.turn.executionKind === "system_prompt") {
          const text = result.turn.userContent.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
          const filename = (result.turn.meta as { filename?: unknown } | null)?.filename;
          console.log(`\nSystem prompt${typeof filename === "string" && filename ? ` (${filename})` : ""}:\n${text}`);
        }
        const userText = hooks?.original && !opts.sent
          ? hooks.original.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n\n")
          : result.turn.userText;
        if (userText) console.log(`\nUser${hooks?.original ? (opts.sent ? " (sent)" : " (as written; --sent for what was sent)") : ""}:\n${userText}`);
        if (result.turn.assistantText) console.log(`\nAssistant:\n${result.turn.assistantText}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("wait <sessionId> <turnId>")
    .description("Wait for a turn to finish and print its final reply")
    .option("--stream", "Stream assistant text while waiting")
    .option("--timeout <duration>", "Maximum time to wait, e.g. 90s, 10m, 1h")
    .option("--abort-on-timeout", "Abort the cloud turn if --timeout is reached")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: TurnWaitCliOptions) => {
      const timeoutMs = parseWaitFlags(opts);
      const spaceId = await resolveSpace(sessionsCmd);
      const json = jsonRequested(opts);
      try {
        const waited = await runTurnWait({
          spaceId,
          sessionId,
          turnId,
          stream: Boolean(opts.stream),
          timeoutMs,
          abortOnTimeout: Boolean(opts.abortOnTimeout),
          json,
        });
        renderWaitedTurn(waited, { stream: Boolean(opts.stream), json });
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("steer <sessionId> <turnId>")
    .description("Run a queued follow-up now")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).steerTurn(turnId);
        if (jsonRequested(opts)) return outJson(result);
        ok(`Turn steered: ${result.turn.id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("stop <sessionId> <turnId>")
    .description("Stop a running turn")
    .option("--confirm-stopped", "Settle a terminal run Cohub cannot reach, once it has stopped there")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { confirmStopped?: boolean; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        await client.space(spaceId).session(sessionId).abort({ turnId });
        if (jsonRequested(opts)) return outJson({ ok: true, turnId });
        return ok(`Stop requested: ${turnId}`);
      } catch (e: unknown) {
        if ((e as { code?: unknown }).code !== NATIVE_STOP_CONFIRMATION_REQUIRED) handleHttp(e);
        if (!opts.confirmStopped) {
          if (jsonRequested(opts)) handleHttp(e);
          error("this run cannot be reached from Cohub", "stop it in its terminal, or rerun with --confirm-stopped once it has stopped");
        }
      }
      try {
        const space = client.space(spaceId);
        const status = await space.getSessionRuntime(sessionId);
        if (!status.pending || status.turnId !== turnId) return error("the turn no longer awaits a stop confirmation", `check it with \`cohub spaces sessions turns get ${sessionId} ${turnId}\``);
        await space.confirmRuntimeStopped(sessionId, { confirmed: true, expectedTurnId: turnId, revision: status.revision });
        if (jsonRequested(opts)) return outJson({ ok: true, turnId, stopConfirmed: true });
        ok(`Stop confirmation accepted: ${turnId}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("cancel <sessionId> <turnId>")
    .description("Cancel a queued follow-up")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).cancelTurn(turnId);
        if (jsonRequested(opts)) return outJson(result);
        ok(`Turn cancelled: ${result.turn.id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("fork <sessionId> <turnId>")
    .description("Fork a session from a settled turn into a new session")
    .option("--title <title>", "Title of the new session")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { title?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      try {
        const result = await createClient().space(spaceId).session(sessionId).turn(turnId).fork({ title: opts.title });
        if (jsonRequested(opts)) return outJson(result);
        ok(`Session forked: ${result.session.id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("speak <sessionId> <turnId>")
    .description("Read a turn's reply aloud with the configured voice and print the audio URLs")
    .option("--no-wait", "Return without waiting for audio still being rendered")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, turnId: string, opts: { wait: boolean; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const session = createClient().space(spaceId).session(sessionId);
      try {
        let { speech } = await session.turn(turnId).speak();
        const deadline = Date.now() + 5 * 60_000;
        while (opts.wait && speech.segments.some((segment) => segment.status === "pending") && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 2_000));
          speech = readTurnSpeech((await session.turns.get(turnId)).turn.meta, speech.voice) ?? speech;
        }
        if (speech.segments.some((segment) => segment.status !== "completed")) process.exitCode = 1;
        if (jsonRequested(opts)) return outJson(speech);
        for (const [index, segment] of speech.segments.entries()) {
          console.log(segment.url ?? `  Segment ${index + 1}: ${segment.status}`);
        }
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("index <sessionId>", { hidden: true })
    .description("List lightweight turn index")
    .option("--cursor <sequence>", "Turn sequence cursor")
    .option("--limit <n>", "Page size", "100")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, opts: { cursor?: string; limit?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).turns.index({
          cursor: opts.cursor === undefined ? undefined : parseInteger(opts.cursor, "cursor", { min: 0 }),
          limit: parseInteger(opts.limit ?? "100", "limit", { min: 1, max: 500 }),
        });
        if (jsonRequested(opts)) return outJson(result);
        if (result.turns.length === 0) return console.log("  No turns found");
        table(result.turns, [
          { key: "sequence", label: "Seq" },
          { key: "id", label: "ID" },
          { key: "status", label: "Status" },
          turnUserColumn("userPreview"),
          excerptColumn("assistantPreview", "Assistant"),
        ]);
        if (result.hasMore) console.log(`\n  More turns available — next cursor: ${result.nextCursor}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  turnsCmd
    .command("window <sessionId>", { hidden: true })
    .description("Load turns around a sequence or turn ID")
    .option("--sequence <n>", "Anchor turn sequence")
    .option("--turn <id>", "Anchor turn ID")
    .option("--before <n>", "Turns before anchor", "10")
    .option("--after <n>", "Turns after anchor", "20")
    .option("--json", "Output as JSON")
    .action(async (sessionId: string, opts: { sequence?: string; turn?: string; before?: string; after?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(sessionsCmd);
      if (!opts.sequence && !opts.turn) return error("Missing anchor", "Use --sequence <n> or --turn <id>");
      const client = createClient();
      try {
        const result = await client.space(spaceId).session(sessionId).turns.window({
          sequence: opts.sequence === undefined ? undefined : parseInteger(opts.sequence, "sequence", { min: 0 }),
          turnId: opts.turn,
          before: parseInteger(opts.before ?? "10", "before", { min: 0, max: 200 }),
          after: parseInteger(opts.after ?? "20", "after", { min: 0, max: 200 }),
        });
        if (jsonRequested(opts)) return outJson(result);
        if (result.turns.length === 0) return console.log("  No turns found");
        table(result.turns, [
          { key: "sequence", label: "Seq" },
          { key: "id", label: "ID" },
          { key: "status", label: "Status" },
          turnUserColumn("userText"),
          excerptColumn("assistantText", "Assistant"),
        ]);
        console.log(`\n  Window — older: ${result.hasMoreOlder ? "yes" : "no"}, newer: ${result.hasMoreNewer ? "yes" : "no"}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── Session access operations ──

function registerSessionAccess(sessionsCmd: Command): void {
  const accessCmd = sessionsCmd.command("access").description("Session access control");

  accessCmd
    .command("get <id>")
    .description("Get session access policy")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { json?: boolean }) => {
      const client = createClient();
      try {
        const policy = await client.sessionAccess.get(id);
        if (jsonRequested(opts)) return outJson(policy);
        table([policy], [
          { key: "signed_in_user", label: "Signed-in" },
          { key: "anonymous_user", label: "Anonymous" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  accessCmd
    .command("set <id>")
    .description("Set session anonymous access")
    .option("--anonymous <role>", "Anonymous role (guest|null)")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { anonymous?: string; json?: boolean }) => {
      const client = createClient();
      try {
        const policy = await client.sessionAccess.set(id, {
          anonymous_user: opts.anonymous === undefined || opts.anonymous === "null" ? null : parseChoice(opts.anonymous, "anonymous role", ["guest"] as const),
        });
        if (jsonRequested(opts)) return outJson(policy);
        ok("Session access updated");
        table([policy], [
          { key: "signed_in_user", label: "Signed-in" },
          { key: "anonymous_user", label: "Anonymous" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  accessCmd
    .command("remove <id>")
    .description("Remove session access override")
    .action(async (id: string) => {
      const client = createClient();
      try {
        await client.sessionAccess.remove(id);
        ok(`Session access override removed: ${id}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── Member operations ──

function registerMembers(spacesCmd: Command): void {
  const memCmd = spacesCmd
    .command("members")
    .description("Member management")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  memCmd
    .command("ls")
    .alias("list")
    .description("List space members")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).members.list();
        if (jsonRequested(opts)) return outJson(result);
        if (result.items.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.items, [
          { key: "userId", label: "User ID" },
          { key: "role", label: "Role" },
          { key: "createdAt", label: "Since" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  memCmd
    .command("update <userId> <role>")
    .description("Change member role (host | builder | guest)")
    .action(async (userId: string, role: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        await client.space(spaceId).members.update(userId, parseChoice(role, "role", SPACE_ROLES));
        ok(`${userId} → ${role}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  memCmd
    .command("remove <userId>")
    .description("Remove a member")
    .action(async (userId: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        await client.space(spaceId).members.remove(userId);
        ok(`${userId} removed`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── Access control ──

const ACCESS_COLUMNS = [
  { key: "signed_in_user", label: "Signed-in" },
  { key: "anonymous_user", label: "Anonymous" },
];

function registerAccess(spacesCmd: Command): void {
  const accCmd = spacesCmd
    .command("access")
    .description("Access control")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  accCmd
    .command("get")
    .description("Get access policy")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const policy = await client.space(spaceId).access.get();
        if (jsonRequested(opts)) return outJson(policy);
        table([policy], ACCESS_COLUMNS);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  accCmd
    .command("set")
    .description("Set access policy; omitted options stay unchanged")
    .option("--signed-in <role>", "Role for signed-in users (builder|guest|null)")
    .option("--anonymous <role>", "Role for anonymous users (guest|null)")
    .option("--json", "Output as JSON")
    .action(async (opts: { signedIn?: string; anonymous?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      if (opts.signedIn === undefined && opts.anonymous === undefined) {
        return error("Nothing to update", "Pass --signed-in or --anonymous");
      }
      try {
        const policy = await client.space(spaceId).access.set({
          ...(opts.signedIn !== undefined ? { signed_in_user: parseNullableRole(opts.signedIn, "signed-in role") } : {}),
          ...(opts.anonymous !== undefined ? { anonymous_user: parseNullableRole(opts.anonymous, "anonymous role") } : {}),
        });
        if (jsonRequested(opts)) return outJson(policy);
        ok("Access policy updated");
        table([policy], ACCESS_COLUMNS);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

function registerAppAccess(spacesCmd: Command): void {
  const appAccessCmd = spacesCmd
    .command("app-access")
    .description("Apps whose Actions may use this Space while nobody is present")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  appAccessCmd
    .command("ls")
    .alias("list")
    .description("List offline App access")
    .option("--json", "Output as JSON")
    .action(async (opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        const result = await createClient().space(spaceId).appAccess.list();
        if (jsonRequested(opts)) return outJson(result);
        if (result.items.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.items.map((item) => ({
          grantId: item.grantId,
          app: item.app.title,
          grantedBy: item.grantedBy.displayName,
          scopes: item.scopes.join(", "),
        })), [
          { key: "grantId", label: "Grant ID" },
          { key: "app", label: "App" },
          { key: "grantedBy", label: "Granted by" },
          { key: "scopes", label: "Scopes" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  appAccessCmd
    .command("revoke <grantId>")
    .description("End an App's offline access; the member's own grant stays")
    .action(async (grantId: string) => {
      const spaceId = await resolveSpace(spacesCmd);
      try {
        await createClient().space(spaceId).appAccess.revoke(grantId);
        ok(`${grantId} revoked`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}

// ── Checkpoint operations ──

function registerCheckpoints(spacesCmd: Command): void {
  const cpCmd = spacesCmd
    .command("checkpoints")
    .description("Checkpoint management")
    .hook("preAction", async () => { await resolveSpace(spacesCmd); });

  cpCmd
    .command("ls")
    .alias("list")
    .description("List checkpoints")
    .option("--limit <n>", "Maximum checkpoints to return", (value) => Number(value))
    .option("--cursor <cursor>", "Pagination cursor")
    .option("--json", "Output as JSON")
    .action(async (opts: { limit?: number; cursor?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).checkpoints.list({
          limit: opts.limit,
          cursor: opts.cursor,
        });
        if (jsonRequested(opts)) return outJson(result);
        if (result.checkpoints.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(result.checkpoints, [
          { key: "id", label: "ID" },
          { key: "commitHash", label: "Commit" },
          { key: "description", label: "Description" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cpCmd
    .command("get <id>")
    .description("Checkpoint details")
    .option("--json", "Output as JSON")
    .action(async (id: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).checkpoints.get(id);
        if (jsonRequested(opts)) return outJson(result);
        table([result.checkpoint], [
          { key: "id", label: "ID" },
          { key: "commitHash", label: "Commit" },
          { key: "description", label: "Description" },
          { key: "forkCount", label: "Forks" },
          { key: "createdAt", label: "Created" },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cpCmd
    .command("create [description]")
    .description("Create a checkpoint")
    .option("--json", "Output as JSON")
    .action(async (description: string | undefined, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const result = await client.space(spaceId).checkpoints.create(description ?? null);
        if (jsonRequested(opts)) return outJson(result);
        ok(`Checkpoint created — taskRunId: ${result.taskRunId}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cpCmd
    .command("ls-tree <checkpointId> [path]")
    .description("List checkpoint tree")
    .option("--json", "Output as JSON")
    .action(async (checkpointId: string, path: string | undefined, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const tree = await client.space(spaceId).checkpoints(checkpointId).files.list(path === undefined ? "" : await resolveSpacePath(spaceId, path));
        if (jsonRequested(opts)) return outJson(tree);
        if (tree.entries.length === 0) {
          console.log("  (empty)");
          return;
        }
        table(tree.entries, [
          { key: "name", label: "Name" },
          { key: "type", label: "Type" },
          { key: "size", label: "Size" },
          { key: "mimeType", label: "MIME" },
          { key: "mtimeMs", label: "Modified", format: formatEpochMs },
        ]);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cpCmd
    .command("show <checkpointId> <path>")
    .description("Show checkpoint file content")
    .option("--json", "Output as JSON")
    .action(async (checkpointId: string, path: string, opts: { json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        const target = await resolveSpacePath(spaceId, path);
        const file = await client.space(spaceId).checkpoints(checkpointId).files.get(target);
        if (jsonRequested(opts)) return outJson(await fileJson(file, target));
        if (!file) return error(`'${target}' was not saved in ${checkpointId}`);
        exitOnClosedStdout();
        await writeFileBody(new Response(await file.bytes()), target, `cohub spaces checkpoints show ${checkpointId} ${target}`);
      } catch (e: unknown) {
        handleHttp(e);
      }
    });

  cpCmd
    .command("diff <checkpointId> [path]")
    .description("Show checkpoint diff vs parent (or --base)")
    .option("--base <checkpointId>", "Compare against another checkpoint")
    .option("--json", "Output as JSON")
    .action(async (checkpointId: string, path: string | undefined, opts: { base?: string; json?: boolean }) => {
      const spaceId = await resolveSpace(spacesCmd);
      const client = createClient();
      try {
        if (path) {
          const file = await client.space(spaceId).checkpoints(checkpointId).diff.file(await resolveSpacePath(spaceId, path), { base: opts.base ?? null });
          if (jsonRequested(opts)) return outJson(file);
          printDiffFile(file);
          return;
        }
        const summary = await client.space(spaceId).checkpoints(checkpointId).diff.summary({ base: opts.base ?? null });
        if (jsonRequested(opts)) return outJson(summary);
        printDiffSummary(summary, {
          emptyLabel: "  (no changes)",
          footer: summary.truncated ? "  … truncated" : null,
        });
      } catch (e: unknown) {
        handleHttp(e);
      }
    });
}
