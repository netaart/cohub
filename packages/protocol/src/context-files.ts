/** Instruction files the agent loads from a workspace, mod or user config root into its system prompt. */
export const CONTEXT_FILE_NAMES = ["AGENTS.md", "CLAUDE.md"] as const;

/** Each context file is loaded up to this many UTF-8 bytes; the rest is truncated. */
export const CONTEXT_FILE_MAX_BYTES = 32 * 1024;

/** Whether a workspace-relative path is a root context file. */
export function isContextFilePath(path: string): boolean {
  return (CONTEXT_FILE_NAMES as readonly string[]).includes(path.replace(/^\/+/, ""));
}

/** Byte size of a context file as the agent caps it, or null when it fits. */
export function contextFileOverflowBytes(content: string): number | null {
  const bytes = new TextEncoder().encode(content.trim()).length;
  return bytes > CONTEXT_FILE_MAX_BYTES ? bytes : null;
}

/** Ordered catalog scopes from lowest to highest precedence. */
export const SKILL_SCOPES = ["platform", "mod", "user", "project"] as const;

export type SkillScope = (typeof SKILL_SCOPES)[number];

/** Runtime type guard narrowing unknown inputs to a valid SkillScope without type casts. */
export function isSkillScope(value: unknown): value is SkillScope {
  return typeof value === "string" && (SKILL_SCOPES as readonly string[]).includes(value);
}
