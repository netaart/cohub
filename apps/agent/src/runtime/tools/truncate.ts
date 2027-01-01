import { Buffer } from "node:buffer";

export const DEFAULT_MAX_LINES = 2000;
export const DEFAULT_MAX_BYTES = 50 * 1024;

export interface TruncationResult {
  content: string;
  truncated: boolean;
  truncatedBy: "lines" | "bytes" | null;
  totalLines: number;
  totalBytes: number;
  outputLines: number;
  outputBytes: number;
  lastLinePartial: boolean;
  firstLineExceedsLimit: boolean;
  maxLines: number;
  maxBytes: number;
}

export interface TruncationOptions {
  maxLines?: number;
  maxBytes?: number;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function truncateLine(line: string, maxChars = 500): { text: string; wasTruncated: boolean } {
  if (line.length <= maxChars) return { text: line, wasTruncated: false };
  return { text: `${line.slice(0, maxChars)}`, wasTruncated: true };
}

const BASH_LINE_PREVIEW_CHARS = 500;

function countLines(text: string) {
  let lines = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines++;
  return lines;
}

function bashEdge(output: string, side: "head" | "tail", maxLines: number, maxBytes: number): string {
  const tail = side === "tail";
  const window = tail ? output.slice(-maxBytes - 1) : output.slice(0, maxBytes + 1);
  const lines = window.split("\n");
  const kept: string[] = [];
  let remaining = maxBytes;
  for (let i = 0; i < Math.min(maxLines, lines.length); i++) {
    const line = lines[tail ? lines.length - 1 - i : i] ?? "";
    const size = Buffer.byteLength(line) + (i ? 1 : 0);
    if (size > remaining) {
      if (!kept.some((value) => value !== "" && value !== "\r")) {
        const limit = BASH_LINE_PREVIEW_CHARS;
        const chars = Array.from(tail ? line.slice(-2 * limit) : line.slice(0, 2 * limit));
        kept.push((tail ? chars.slice(-limit) : chars.slice(0, limit)).join(""));
      }
      break;
    }
    kept.push(line);
    remaining -= size;
  }
  return (tail ? kept.reverse() : kept).join("\n");
}

export function truncateBashOutput(output: string): TruncationResult {
  const maxLines = DEFAULT_MAX_LINES;
  const maxBytes = DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(output);
  const totalLines = countLines(output);
  const truncatedBy = totalBytes > maxBytes ? "bytes" : totalLines > maxLines ? "lines" : null;
  let content = output;
  if (truncatedBy) {
    const marker = `\n[Middle omitted (${totalLines} ${totalLines === 1 ? "line" : "lines"}, ${formatSize(totalBytes)} total). Redirect output to a file to inspect specific ranges.]\n`;
    const bytes = maxBytes - Buffer.byteLength(marker);
    const headBytes = Math.floor(bytes / 3);
    const headLines = Math.floor((maxLines - 1) / 3);
    const head = bashEdge(output, "head", headLines, headBytes);
    const tail = bashEdge(output, "tail", maxLines - 1 - headLines, bytes - headBytes);
    content = head + marker + tail;
  }
  return {
    content,
    truncated: truncatedBy !== null,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: truncatedBy ? countLines(content) : totalLines,
    outputBytes: truncatedBy ? Buffer.byteLength(content) : totalBytes,
    lastLinePartial: false,
    firstLineExceedsLimit: totalBytes > maxBytes && Buffer.byteLength(output.split("\n", 1)[0] ?? "") > maxBytes,
    maxLines,
    maxBytes,
  };
}

export function truncateHead(content: string, options: TruncationOptions = {}): TruncationResult {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const lines = content.split("\n");
  const totalLines = lines.length;

  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return {
      content,
      truncated: false,
      truncatedBy: null,
      totalLines,
      totalBytes,
      outputLines: totalLines,
      outputBytes: totalBytes,
      lastLinePartial: false,
      firstLineExceedsLimit: false,
      maxLines,
      maxBytes,
    };
  }

  const firstLineBytes = Buffer.byteLength(lines[0] ?? "", "utf-8");
  if (firstLineBytes > maxBytes) {
    return {
      content: "",
      truncated: true,
      truncatedBy: "bytes",
      totalLines,
      totalBytes,
      outputLines: 0,
      outputBytes: 0,
      lastLinePartial: false,
      firstLineExceedsLimit: true,
      maxLines,
      maxBytes,
    };
  }

  const output: string[] = [];
  let outputBytes = 0;
  let truncatedBy: "lines" | "bytes" = "lines";
  for (let i = 0; i < lines.length && i < maxLines; i++) {
    const line = lines[i] ?? "";
    const lineBytes = Buffer.byteLength(line, "utf-8") + (i > 0 ? 1 : 0);
    if (outputBytes + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      break;
    }
    output.push(line);
    outputBytes += lineBytes;
  }

  return {
    content: output.join("\n"),
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: output.length,
    outputBytes: Buffer.byteLength(output.join("\n"), "utf-8"),
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}
