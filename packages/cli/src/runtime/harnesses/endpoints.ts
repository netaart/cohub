import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { baseUrlHost } from "@neta-art/cohub";

const MAX_CONFIG_BYTES = 1024 * 1024;
const LOOKUP_TIMEOUT_MS = 1_000;

export type ConfiguredEndpoints = {
  since: number;
  host(message: { provider?: string | null; model?: string | null }): string | null;
};

export type EndpointIdentity = { provider: string; endpoints?: ConfiguredEndpoints | null };

/** An absent file counts by its directory's mtime, which moves when it is created or deleted. */
export async function readConfigs(paths: string[], parse: (raw: string) => unknown): Promise<{ values: unknown[]; since: number }> {
  const entries = await Promise.all(paths.map(async (path) => {
    const info = await stat(path).catch(() => null);
    const changedAt = info?.mtimeMs ?? (await stat(dirname(path)).catch(() => null))?.mtimeMs ?? 0;
    const value = info?.isFile() && info.size <= MAX_CONFIG_BYTES ? await readFile(path, "utf8").then(parse).catch(() => null) : null;
    return { value, changedAt };
  }));
  return { values: entries.map((entry) => entry.value), since: Math.max(0, ...entries.map((entry) => entry.changedAt)) };
}

export async function configFilesIn(directory: string, suffix: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => []);
  return names.filter((name) => name.endsWith(suffix)).sort().map((name) => join(directory, name));
}

export async function bestEffort<T>(lookup: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS); timer.unref?.(); });
  try { return await Promise.race([Promise.resolve().then(lookup).catch(() => null), timeout]); }
  finally { clearTimeout(timer); }
}

export function endpointHost(endpoints: ConfiguredEndpoints | null | undefined, message: { provider?: string | null; model?: string | null }): string | null {
  try { return endpoints?.host(message) ?? null; } catch { return null; }
}

export const configuredHost = (url: unknown): string | null => typeof url === "string" && !url.includes("$") ? baseUrlHost(url) : null;
