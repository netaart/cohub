import { posix, win32 } from "node:path";

export function isWindowsOs(os?: string | null): boolean {
  const value = os?.toLowerCase();
  return value === "windows" || value === "win32";
}

/** A folder path as a machine's API stores it, in that machine's own path rules; null when it is not absolute. */
export function normalizeMachineRoot(raw: string, os?: string | null): string | null {
  // Keep folder names that end in a space; trimming would name a different folder.
  const value = raw;
  if (!value) return null;
  if (isWindowsOs(os)) {
    if (!/^(?:[A-Za-z]:[\\/]|\\\\)/.test(value)) return null;
    const normalized = win32.normalize(value.replaceAll("/", "\\")).toLowerCase();
    return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
  }
  if (!value.startsWith("/")) return null;
  const normalized = posix.normalize(value);
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
}

export function machineBasename(root: string, os?: string | null): string {
  return isWindowsOs(os) ? win32.basename(root) : posix.basename(root);
}
