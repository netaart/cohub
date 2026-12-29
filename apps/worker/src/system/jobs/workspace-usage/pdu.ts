import { spawn } from "node:child_process";

export const PDU_VERSION = "0.24.0";
export const pduBinary = () => process.env.WORKSPACE_USAGE_PDU_PATH || "pdu";

const MAX_STDOUT = 64 * 1024;
const MAX_STDERR_LINE = 16 * 1024;
const KEEP_STDERR_HALF = MAX_STDERR_LINE / 2;
const MAX_ERROR_LEN = 300;
const ERROR_HEAD_LEN = 180;
const ERROR_TAIL_LEN = MAX_ERROR_LEN - ERROR_HEAD_LEN - 3;

// Entries deleted mid-walk are ignored; permission denied on descendants keeps
// the readable total alongside `error`; any other error fails the scan.
const VANISHED_ENTRY = /\(os error 2\)$/;
const PERMISSION_DENIED = /\(os error 13\)$/;
const PDU_ERROR_PREFIX = /^\[error\] (?:read_dir|symlink_metadata|access entry) /;

export type ClassifiedStderr = { fatal: string | null; partial: string | null };
export type PduResult = { bytes: number; error: string | null };

export function clipStderrLine(line: string) {
  return line.length <= MAX_ERROR_LEN
    ? line
    : `${line.slice(0, ERROR_HEAD_LEN)}...${line.slice(-ERROR_TAIL_LEN)}`;
}

function descendantQuotedPrefix(rootPath?: string) {
  if (!rootPath) return null;
  const trimmed = rootPath === "/" ? "" : rootPath.replace(/\/+$/, "");
  return `${JSON.stringify(trimmed).slice(0, -1)}/`;
}

/** Splits stderr into lines as it streams so no error suffix is lost to buffering limits. */
export function createStderrClassifier(rootPath?: string) {
  let buffer = "";
  let fatal: string | null = null;
  let partial: string | null = null;
  const descendantPrefix = descendantQuotedPrefix(rootPath);

  const classify = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || VANISHED_ENTRY.test(trimmed)) return;
    const clipped = clipStderrLine(trimmed);
    if (
      descendantPrefix &&
      PERMISSION_DENIED.test(trimmed) &&
      PDU_ERROR_PREFIX.test(trimmed) &&
      trimmed.replace(PDU_ERROR_PREFIX, "").startsWith(descendantPrefix)
    ) {
      partial ??= clipped;
      return;
    }
    fatal ??= clipped;
  };

  return {
    push(chunk: string) {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop() ?? "";
      if (buffer.length > MAX_STDERR_LINE) {
        buffer = `${buffer.slice(0, KEEP_STDERR_HALF)}...${buffer.slice(-(KEEP_STDERR_HALF - 3))}`;
      }
      lines.forEach(classify);
    },
    end(): ClassifiedStderr {
      classify(buffer);
      buffer = "";
      return { fatal, partial };
    },
  };
}

export function parsePduOutput(stdout: string, stderr: ClassifiedStderr, code: number | null): PduResult {
  const detail = stderr.fatal ?? stderr.partial;
  if (code !== 0) throw new Error(`pdu exited with code ${code}${detail ? `: ${detail}` : ""}`);
  if (stderr.fatal) throw new Error(`pdu read error: ${stderr.fatal}`);
  const value = JSON.parse(stdout);
  const size = value?.tree?.size;
  if (value?.pdu !== PDU_VERSION || value?.unit !== "bytes" || !Number.isSafeInteger(size) || size < 0) {
    throw new Error("unexpected pdu output");
  }
  return { bytes: size as number, error: stderr.partial ? `pdu read error: ${stderr.partial}` : null };
}

const PDU_ARGS = [
  "--quantity=block-size", "--deduplicate-hardlinks", "--one-file-system", "--json-output",
  "--max-depth=1", "--no-sort", "--omit-json-shared-details", "--omit-json-shared-summary",
];

/**
 * pdu runs under coreutils `timeout`, so it dies at the deadline even if this
 * process is paused or gone. SIGTERM to `timeout` is forwarded to pdu.
 */
export function runPdu(input: { path: string; threads: number; deadline: number; binary?: string }): Promise<PduResult> {
  return new Promise((resolve, reject) => {
    const remainingMs = input.deadline - Date.now();
    if (remainingMs < 1000) return reject(new Error("workspace scan deadline passed"));
    let stdout = "";
    const stderr = createStderrClassifier(input.path);
    let failure: Error | null = null;
    const child = spawn("timeout", [
      "--signal=KILL", `${Math.floor(remainingMs / 1000)}s`,
      input.binary ?? pduBinary(), `--threads=${input.threads}`, ...PDU_ARGS, "--", input.path,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    const stop = (message: string) => {
      failure ??= new Error(message);
      child.kill("SIGTERM");
    };
    const timer = setTimeout(() => stop("pdu timed out"), remainingMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length + chunk.length > MAX_STDOUT) stop("pdu output too large");
      else stdout += chunk.toString("utf8");
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => stderr.push(chunk));
    child.on("error", (error) => { failure ??= error; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      // `timeout` re-raises the KILL it sent, or exits 124/137.
      if (signal === "SIGKILL" || code === 124 || code === 137) return reject(new Error("pdu timed out"));
      try { resolve(parsePduOutput(stdout, stderr.end(), code)); } catch (error) { reject(error); }
    });
  });
}

function probe(command: string, args: string[], expect: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString("utf8"); });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0 && out.includes(expect)));
  });
}

export async function isPduAvailable(binary = pduBinary()) {
  const [pdu, timeout] = await Promise.all([probe(binary, ["--version"], PDU_VERSION), probe("timeout", ["--version"], "timeout")]);
  return pdu && timeout;
}
