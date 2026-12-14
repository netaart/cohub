import { isChatTurn, leadingCommand, readChatSampling, readSystemPromptTurnId, resolveHarness, RUNTIME_MAX_BATCH_INPUT_BYTES, RUNTIME_MAX_BATCH_MESSAGES } from "@cohub/protocol";

/**
 * Bound one claim so a single Runtime execution stays inside the transfer budget.
 * A single oversized input cannot be split further; the transport reports that clearly.
 */
export function limitBatchSize<T>(
  turns: T[],
  sizeOf: (turn: T) => number,
  limits: { messages: number; bytes: number } = { messages: RUNTIME_MAX_BATCH_MESSAGES, bytes: RUNTIME_MAX_BATCH_INPUT_BYTES },
): T[] {
  const batch: T[] = [];
  let bytes = 0;
  for (const turn of turns) {
    if (batch.length >= limits.messages) break;
    const size = sizeOf(turn);
    if (batch.length > 0 && bytes + size > limits.bytes) break;
    batch.push(turn);
    bytes += size;
  }
  return batch.length ? batch : turns.slice(0, 1);
}

export function limitBatchToExecutionSettings<T extends { meta: unknown }>(turns: T[]): T[] {
  const settingsOf = (turn: T) => {
    const meta = turn.meta && typeof turn.meta === "object" ? turn.meta as { approvalMode?: unknown; context?: { kind?: string } } : {};
    if (meta.context?.kind === "channel") return null;
    const mode = isChatTurn(meta) ? `chat:${readSystemPromptTurnId(meta)}:${JSON.stringify(readChatSampling(meta))}` : "agent";
    return `${resolveHarness(meta)}:${String(meta.approvalMode)}:${mode}`;
  };
  const first = turns[0];
  if (!first || turns.length === 1) return turns;
  const settings = settingsOf(first);
  if (settings === null) return turns.slice(0, 1);
  const end = turns.findIndex((turn, index) => index > 0 && settingsOf(turn) !== settings);
  return end === -1 ? turns : turns.slice(0, end);
}

export function limitBatchToCommands<T extends { userContent: unknown }>(turns: T[]): T[] {
  const command = (turn: T) => {
    const first = Array.isArray(turn.userContent) ? turn.userContent[0] as { type?: unknown; text?: unknown } | undefined : undefined;
    return first?.type === "shell_command" || (first?.type === "text" && typeof first.text === "string" && leadingCommand(first.text) !== null);
  };
  const end = turns.findIndex(command);
  return end === 0 ? turns.slice(0, 1) : end > 0 ? turns.slice(0, end) : turns;
}

/** Merged follow-ups run as one Turn, so the newest context window request in the batch wins. */
export function resolveBatchContextWindow(turns: Array<{ meta: unknown }>): number | undefined {
  for (const turn of [...turns].reverse()) {
    const value = (turn.meta as Record<string, unknown> | null)?.requestedContextWindow;
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  }
  return undefined;
}
