import type { HarnessCommand } from "@neta-art/cohub";

const NAME = /^[\w:.-]{1,100}$/;
const clip = (value: unknown, limit: number) => typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, limit) : undefined;

export function catalogCommand(name: string, trigger: "/" | "$", source: HarnessCommand["source"], details: { description?: unknown; argumentHint?: unknown } = {}): HarnessCommand | null {
  if (!NAME.test(name)) return null;
  const description = clip(details.description, 300), argumentHint = clip(details.argumentHint, 200);
  return { name, insert: `${trigger}${name}`, source, ...(description ? { description } : {}), ...(argumentHint ? { argumentHint } : {}) };
}

export const listedCommands = (commands: Array<HarnessCommand | null>) => {
  const seen = new Set<string>();
  return commands.filter((command): command is HarnessCommand => command !== null && !seen.has(command.name) && Boolean(seen.add(command.name))).slice(0, 500);
};

export const unsupportedCommands = (names: unknown[]) =>
  [...new Set(names.filter((name): name is string => typeof name === "string" && NAME.test(name)))].slice(0, 500);
