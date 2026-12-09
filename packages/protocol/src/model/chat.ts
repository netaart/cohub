import type { ContentBlock } from "../core/content.js";

export type PromptMode = "agent" | "chat";

export const MAX_SYSTEM_PROMPT_CHARS = 500_000;
export const SYSTEM_PROMPT_EXTENSIONS = [".md", ".markdown", ".txt", ".prompt"] as const;

export type SystemPrompt = { text: string; filename?: string | null };

export type SystemPromptInput = { path: string } | SystemPrompt;

export type ChatSampling = { temperature?: number; maxTokens?: number };

export const SYSTEM_PROMPT_MESSAGE_KIND = "system_prompt";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export const isChatTurn = (meta: unknown) => record(meta).mode === "chat";

export const readChatSampling = (meta: unknown): ChatSampling => {
  const value = record(meta);
  const temperature = typeof value.temperature === "number" && Number.isFinite(value.temperature) ? value.temperature : undefined;
  const maxTokens = typeof value.maxTokens === "number" && Number.isSafeInteger(value.maxTokens) && value.maxTokens > 0 ? value.maxTokens : undefined;
  return { ...(temperature !== undefined ? { temperature } : {}), ...(maxTokens !== undefined ? { maxTokens } : {}) };
};

export const systemPromptContent = (prompt: SystemPrompt): ContentBlock[] => [{ type: "text", text: prompt.text }];

export const systemPromptMeta = (prompt: SystemPrompt) => ({ filename: prompt.filename?.trim() || null });

export const readSystemPrompt = (content: readonly ContentBlock[] | null | undefined, meta: unknown): SystemPrompt | null => {
  const text = (content ?? []).flatMap((block) => block.type === "text" ? [block.text] : []).join("");
  if (!text) return null;
  const filename = record(meta).filename;
  return { text, filename: typeof filename === "string" && filename ? filename : null };
};

export const sameSystemPrompt = (left: SystemPrompt | null, right: SystemPrompt) =>
  left?.text === right.text && (left.filename?.trim() || null) === (right.filename?.trim() || null);

export const isSystemPromptMessage = (message: { role: string; meta?: unknown }) =>
  message.role === "system" && record(message.meta).messageKind === SYSTEM_PROMPT_MESSAGE_KIND;

export const systemPromptContextText = (prompt: SystemPrompt) => {
  const file = prompt.filename ? ` file="${prompt.filename.replace(/["\r\n]/g, "_")}"` : "";
  return `<system_prompt${file}>\n${prompt.text}\n</system_prompt>`;
};

export const systemPromptClientMessageId = (clientMessageId: string) => `${clientMessageId}:${SYSTEM_PROMPT_MESSAGE_KIND}`;

export const readSystemPromptTurnId = (meta: unknown) => {
  const value = record(meta).systemPromptTurnId;
  return typeof value === "string" && value ? value : null;
};
