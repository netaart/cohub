import type { HttpTransport } from "../transport.js";
import {
  defaultDesktopCommandTimeoutMs,
  isTerminalDesktopCommandStatus,
  DESKTOP_COMMAND_MAX_TIMEOUT_MS,
  DESKTOP_TIMEOUT_ERROR,
  type DesktopCommand,
  type DesktopCommandError,
  type DesktopCommandRecord,
  type DesktopCommandStatus,
} from "@cohub/protocol/desktop-command";

export type {
  DesktopCommand,
  DesktopCommandError,
  DesktopCommandRecord,
  DesktopCommandReply,
  DesktopCommandStatus,
  DesktopAppTarget,
  DesktopCall,
  DesktopFileTarget,
  DesktopOpenCommand,
  DesktopSurface,
  DesktopTarget,
} from "@cohub/protocol/desktop-command";

export type OpenDesktopOptions = {
  commandId?: string;
  targetClientId?: string;
  wait?: boolean;
  timeoutMs?: number;
  reply?: boolean;
  pollIntervalMs?: number;
  signal?: AbortSignal;
};

export type GetDesktopCommandOptions = {
  wait?: boolean;
  timeoutMs?: number;
  pollIntervalMs?: number;
  signal?: AbortSignal;
};

const DEFAULT_POLL_INTERVAL_MS = 300;

const assertTimeoutMs = (timeoutMs: number | undefined): void => {
  if (timeoutMs === undefined) return;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > DESKTOP_COMMAND_MAX_TIMEOUT_MS) {
    throw new RangeError(
      `timeoutMs must be between 1 and ${DESKTOP_COMMAND_MAX_TIMEOUT_MS} milliseconds`,
    );
  }
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export class DesktopCommandsApi {
  constructor(private readonly transport: HttpTransport) {}

  async open(command: DesktopCommand, options: OpenDesktopOptions = {}): Promise<DesktopCommandRecord> {
    assertTimeoutMs(options.timeoutMs);
    const { command: record } = await this.transport.request<{ command: DesktopCommandRecord }>("/api/desktop/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        command,
        ...(options.commandId ? { commandId: options.commandId } : {}),
        ...(options.targetClientId ? { targetClientId: options.targetClientId } : {}),
        ...(options.reply ? { reply: true, ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) } : {}),
      }),
      signal: options.signal,
    });
    if (options.reply || options.wait === false || isTerminalDesktopCommandStatus(record.status)) return record;
    return this.waitFor(record, options);
  }

  async get(commandId: string, options: GetDesktopCommandOptions = {}): Promise<DesktopCommandRecord> {
    assertTimeoutMs(options.timeoutMs);
    const { command } = await this.transport.request<{ command: DesktopCommandRecord }>(
      `/api/desktop/commands/${encodeURIComponent(commandId)}`,
      { signal: options.signal },
    );
    return options.wait ? this.waitFor(command, options) : command;
  }

  /** The target desktop accepts before running; `accepted: false` means drop it. */
  accept(commandId: string) {
    return this.transport.request<{ accepted: boolean; command: DesktopCommandRecord }>(
      `/api/desktop/commands/${encodeURIComponent(commandId)}/accept`,
      { method: "POST" },
    );
  }

  reportResult(
    commandId: string,
    input: { status: DesktopCommandStatus; result?: unknown; error?: DesktopCommandError | null },
  ) {
    return this.transport.request<{ command: DesktopCommandRecord }>(
      `/api/desktop/commands/${encodeURIComponent(commandId)}/result`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }

  private async waitFor(record: DesktopCommandRecord, options: GetDesktopCommandOptions): Promise<DesktopCommandRecord> {
    const pollIntervalMs = Math.max(50, options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    const deadline = Date.now() + (options.timeoutMs ?? defaultDesktopCommandTimeoutMs(record.command));
    let latest = record;
    while (!isTerminalDesktopCommandStatus(latest.status)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        return { ...latest, status: "timeout", error: DESKTOP_TIMEOUT_ERROR, settledAt: new Date().toISOString() };
      }
      await sleep(Math.min(pollIntervalMs, remaining), options.signal);
      latest = await this.get(latest.commandId, { signal: options.signal });
    }
    return latest;
  }
}
