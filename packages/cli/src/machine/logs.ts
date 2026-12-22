import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import type { Command } from "commander";
import { error, formatLocalDateTime, json, jsonRequested } from "../output.js";
import type { RuntimeDiagnosticLevel } from "../runtime/diagnostics.js";
import { atLeastLevel, diagnosticLevels } from "../runtime/presentation.js";
import { formatMachineLog, machineLogPath } from "./local.js";

/** The log is never rotated, so only its end is read. */
const TAIL_BYTES = 4 * 1024 * 1024;

type Entry = { time?: string; level?: string; msg?: string };

function parse(line: string): Entry {
  try {
    const entry = JSON.parse(line) as Entry | null;
    if (entry && typeof entry === "object") return entry;
  } catch { /* A crash writes plain text. */ }
  return { level: "ERROR", msg: line };
}

const levelOf = (entry: Entry) => {
  const level = entry.level?.toLowerCase() as RuntimeDiagnosticLevel;
  return diagnosticLevels.includes(level) ? level : "info";
};

/** Whole lines written since the last call; the first call starts near the end. */
function createLogReader(path: string) {
  let offset: number | null = null;
  return (): string[] => {
    let file: number;
    try {
      file = openSync(path, "r");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw cause;
    }
    try {
      const { size } = fstatSync(file);
      const first = offset === null;
      const start = offset === null ? Math.max(0, size - TAIL_BYTES) : offset > size ? 0 : offset;
      const buffer = Buffer.alloc(size - start);
      const read = buffer.subarray(0, readSync(file, buffer, 0, buffer.length, start));
      const end = read.lastIndexOf(10) + 1;
      offset = start + end;
      const lines = read.subarray(0, end).toString("utf8").split("\n");
      return (first && start > 0 ? lines.slice(1) : lines).filter((line) => line.trim());
    } finally {
      closeSync(file);
    }
  };
}

function formatEntry(line: string, entry: Entry): string | null {
  const text = formatMachineLog(line);
  if (!text || !entry.time) return text;
  return `${formatLocalDateTime(entry.time)}  ${levelOf(entry).toUpperCase().padEnd(5)}  ${text}`;
}

export function registerMachineLogs(machine: Command) {
  machine
    .command("logs")
    .description("Read what Cohub logged while serving from this computer")
    .option("-l, --limit <count>", "Number of lines", "100")
    .option("--level <level>", "Minimum level: info, warn, error", "info")
    .option("-f, --follow", "Keep watching")
    .option("--json", "JSON output, one line per entry with --follow")
    .action(async (options: { limit: string; level: RuntimeDiagnosticLevel; follow?: boolean; json?: boolean }) => {
      const limit = Number(options.limit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) error("Use a limit from 1 to 10000");
      if (!diagnosticLevels.includes(options.level)) error("Use info, warn or error");
      const asJson = jsonRequested(options);
      const read = createLogReader(machineLogPath());
      const next = () => read().map((line) => ({ line, entry: parse(line) })).filter(({ entry }) => atLeastLevel(levelOf(entry), options.level));
      const print = (items: ReturnType<typeof next>) => {
        for (const { line, entry } of items) {
          const text = asJson ? JSON.stringify(entry) : formatEntry(line, entry);
          if (text) process.stdout.write(`${text}\n`);
        }
      };
      const recent = next().slice(-limit);
      if (asJson && !options.follow) return json(recent.map(({ entry }) => entry));
      print(recent);
      if (!options.follow) {
        if (!recent.length) process.stdout.write("Nothing logged. `cohub machine up` starts serving in the background\n");
        return;
      }
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      while (!controller.signal.aborted) {
        await delay(1000, undefined, { signal: controller.signal }).catch(() => undefined);
        print(next());
      }
    });
}
