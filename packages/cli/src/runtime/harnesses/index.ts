import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { LOCAL_HARNESSES, type LocalHarness, type RuntimeCapabilities } from "@neta-art/cohub";
import { harnessExecutableCandidates } from "./process.js";
import type { CatalogCache } from "../model-catalog.js";
import { piHarness } from "./pi.js";
import { codexHarness } from "./codex.js";
import { claudeHarness } from "./claude.js";
import { workbuddyHarness } from "./workbuddy.js";
import { cursorHarness } from "./cursor.js";
import { antigravityHarness } from "./antigravity.js";
import type { HarnessCatalog, HarnessExecutables, LocalHarnessAdapter, NativeTranscriptFormat } from "./types.js";

export type { HarnessCatalog, HarnessExecutables, HarnessModel, HarnessResult, LocalHarnessAdapter } from "./types.js";
export { harnessCommand, harnessExecutableCandidates } from "./process.js";

/** Every local harness is one adapter; the protocol registry lists their identities. Built lazily to tolerate import cycles. */
let registry: Readonly<Record<LocalHarness, LocalHarnessAdapter>> | null = null;
const adapters = () => registry ??= {
  pi: piHarness,
  codex: codexHarness,
  claude: claudeHarness,
  workbuddy: workbuddyHarness,
  cursor: cursorHarness,
  antigravity: antigravityHarness,
};

export const harnessAdapter = (harness: LocalHarness): LocalHarnessAdapter => adapters()[harness];
export const harnessExecutable = (harness: LocalHarness, executables: HarnessExecutables) => executables[harness] || adapters()[harness].binary;
export const transcriptFormat = (harness: LocalHarness): NativeTranscriptFormat => adapters()[harness].transcript;

/** Discover installed executables only; authentication/capability errors stay explicit. */
export async function installedHarnesses(cwd: string, executables: HarnessExecutables, path = process.env.PATH ?? ""): Promise<LocalHarness[]> {
  const explicit = LOCAL_HARNESSES.filter((harness) => executables[harness]);
  const found = await Promise.all((explicit.length ? explicit : LOCAL_HARNESSES).map(async (harness) => {
    for (const candidate of harnessExecutableCandidates(harnessExecutable(harness, executables), cwd, path)) {
      try { await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK); if ((await stat(candidate)).isFile()) return harness; }
      catch { /* Try the next PATH entry. */ }
    }
    return null;
  }));
  return found.filter((harness): harness is LocalHarness => harness !== null);
}

/** Whatever a harness offers beyond its models. A failed probe keeps `previous`, never failing discovery. */
async function harnessFeatures(harnesses: LocalHarness[], executables: HarnessExecutables, cwd: string, previous?: RuntimeCapabilities): Promise<Pick<RuntimeCapabilities, "approvalModes">> {
  const entries = await Promise.all(harnesses.map(async (harness) => {
    const modes = await adapters()[harness].approvalModes?.(harnessExecutable(harness, executables), cwd).catch(() => previous?.approvalModes?.[harness] ?? []);
    return modes?.length ? [[harness, modes] as const] : [];
  }));
  const approvalModes = Object.fromEntries(entries.flat());
  return Object.keys(approvalModes).length ? { approvalModes } : {};
}

function commandsOf(entries: Array<readonly [LocalHarness, HarnessCatalog["commands"]]>): Pick<RuntimeCapabilities, "commands"> {
  const commands = Object.fromEntries(entries.filter(([, value]) => value));
  return Object.keys(commands).length ? { commands } : {};
}

/**
 * Explicitly requested harnesses must all work. With `onUnavailable`, a failing harness is reported
 * and left out instead, so auto-discovery still starts with the ones that work.
 */
export async function discoverHarnesses(harnesses: LocalHarness[], executables: HarnessExecutables, cwd: string, onUnavailable?: (harness: LocalHarness, error: unknown) => void, cache?: CatalogCache): Promise<RuntimeCapabilities> {
  const catalogs = await Promise.all(harnesses.map(async (harness) => {
    try { return { harness, ...await adapters()[harness].catalog(harnessExecutable(harness, executables), cwd, { cache }) }; }
    catch (error) {
      if (!onUnavailable) throw error;
      onUnavailable(harness, error);
      return null;
    }
  }));
  const found = catalogs.filter((catalog) => catalog !== null);
  const available = found.map((catalog) => catalog.harness);
  return {
    harnesses: available, models: found.flatMap((catalog) => catalog.models),
    ...await harnessFeatures(available, executables, cwd), ...commandsOf(found.map((catalog) => [catalog.harness, catalog.commands] as const)),
  };
}

export async function refreshHarnesses(current: RuntimeCapabilities, executables: HarnessExecutables, cwd: string, onUnavailable: (harness: LocalHarness, error: unknown) => void, options: { target?: LocalHarness; cache?: CatalogCache } = {}): Promise<RuntimeCapabilities> {
  const { target, cache } = options;
  const catalogs = await Promise.all(current.harnesses.map(async (harness): Promise<HarnessCatalog> => {
    const previous = { models: current.models.filter((model) => model.harness === harness), commands: current.commands?.[harness] };
    if (target && harness !== target) return previous;
    try { return await adapters()[harness].catalog(harnessExecutable(harness, executables), cwd, { strict: true, cache }); }
    catch (error) {
      onUnavailable(harness, error);
      return previous;
    }
  }));
  const { commands: _commands, ...rest } = current;
  const next = { models: catalogs.flatMap((catalog) => catalog.models), ...commandsOf(current.harnesses.map((harness, index) => [harness, catalogs[index]?.commands] as const)) };
  if (target) return { ...rest, ...next };
  return { harnesses: current.harnesses, ...next, ...await harnessFeatures(current.harnesses, executables, cwd, current) };
}
