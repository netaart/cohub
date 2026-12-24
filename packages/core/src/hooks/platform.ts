import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PLATFORM_HOOKS_DIR } from "@cohub/protocol";
import { buildHookRunCommand } from "./cache.js";
import { isSpaceHookFileName, parsePlatformHookDefinition } from "./parse.js";
import { PROMPT_HOOK_OUTPUT_MAX_BYTES, type PromptHookExecution } from "./prompt.js";
import type { SpaceHookDefinition } from "./types.js";

const PLATFORM_DIR = "platform";
const RELOAD_INTERVAL_MS = 10_000;
const MAX_CONCURRENT_PROCESSES = 16;
const STDERR_MAX_BYTES = 64 * 1024;
const BASE_ENV_KEYS = ["PATH", "LANG", "LC_ALL", "TZ", "NODE_EXTRA_CA_CERTS"] as const;

type Logger = Pick<Console, "warn">;

export function createPlatformHooksLoader(input: { root: string; logger?: Logger; reloadIntervalMs?: number }) {
  const dir = join(input.root, PLATFORM_DIR, PLATFORM_HOOKS_DIR);
  const logger = input.logger ?? console;
  const interval = input.reloadIntervalMs ?? RELOAD_INTERVAL_MS;
  const reported = new Map<string, string>();
  const lastValid = new Map<string, SpaceHookDefinition>();
  let cached: { definitions: SpaceHookDefinition[]; loadedAt: number } | null = null;
  let loading: Promise<SpaceHookDefinition[]> | null = null;

  const read = async () => {
    const entries = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const definitions: SpaceHookDefinition[] = [];
    for (const entry of entries.filter(isSpaceHookFileName).sort()) {
      const path = `${PLATFORM_HOOKS_DIR}/${entry}`;
      try {
        const definition = parsePlatformHookDefinition(await readFile(join(dir, entry), "utf8"), path);
        lastValid.set(path, definition);
        definitions.push(definition);
        reported.delete(path);
      } catch (error) {
        const previous = lastValid.get(path);
        if (previous) definitions.push(previous);
        const message = error instanceof Error ? error.message : String(error);
        if (reported.get(path) !== message) logger.warn(`[PromptHooks] invalid platform hook ${path}${previous ? ", keeping its last valid version" : ""}: ${message}`);
        reported.set(path, message);
      }
    }
    return definitions;
  };

  return {
    dir,
    async load(): Promise<SpaceHookDefinition[]> {
      if (cached && Date.now() - cached.loadedAt < interval) return cached.definitions;
      loading ??= read()
        .then((definitions) => {
          cached = { definitions, loadedAt: Date.now() };
          return definitions;
        })
        .catch((error: unknown) => {
          logger.warn(`[PromptHooks] failed to read platform hooks: ${error instanceof Error ? error.message : String(error)}`);
          return cached?.definitions ?? [];
        })
        .finally(() => {
          loading = null;
        });
      return loading;
    },
  };
}

let running = 0;
const waiting = new Set<() => void>();
async function acquire(deadline: number): Promise<(() => void) | null> {
  while (running >= MAX_CONCURRENT_PROCESSES) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        waiting.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, remaining);
      waiting.add(wake);
    });
  }
  running += 1;
  return () => {
    running -= 1;
    waiting.values().next().value?.();
  };
}

export function buildPlatformHookEnv(definition: SpaceHookDefinition, hookEnv: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const key of [...BASE_ENV_KEYS, ...(definition.passEnv ?? [])]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...definition.env, ...hookEnv };
}

export async function runPlatformHookProcess(input: {
  root: string;
  definition: SpaceHookDefinition;
  env: Record<string, string>;
  input: string;
}): Promise<PromptHookExecution> {
  const timeoutSecs = input.definition.timeoutSecs ?? 10;
  const deadline = Date.now() + timeoutSecs * 1000;
  const release = await acquire(deadline);
  if (!release) return { exitCode: null, stdout: "", stderr: "", error: `timed out after ${timeoutSecs}s waiting for a free platform hook slot` };
  try {
    return await new Promise<PromptHookExecution>((resolve) => {
      const child = spawn("bash", ["-c", buildHookRunCommand(input.definition.run ?? "")], {
        cwd: join(input.root, PLATFORM_DIR),
        env: input.env,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let error: string | undefined;
      const kill = (reason: string) => {
        error ??= reason;
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(() => kill(`timed out after ${timeoutSecs}s`), Math.max(0, deadline - Date.now()));
      child.stdout.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        if (stdoutBytes > PROMPT_HOOK_OUTPUT_MAX_BYTES) return kill(`output exceeds ${PROMPT_HOOK_OUTPUT_MAX_BYTES} bytes`);
        stdout.push(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderrBytes >= STDERR_MAX_BYTES) return;
        stderrBytes += chunk.length;
        stderr.push(chunk);
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(input.input);
      child.on("error", (spawnError) => {
        error ??= spawnError.message;
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({
          exitCode: code,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
          ...(error ? { error } : {}),
        });
      });
    });
  } finally {
    release();
  }
}
