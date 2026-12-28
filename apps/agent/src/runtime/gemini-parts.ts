import type { AssistantMessage, Context, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { convertMessages } from "@earendil-works/pi-ai/api/google-shared";

type Content = ReturnType<typeof convertMessages>[number];
type Block = AssistantMessage["content"][number];

function signature(block: Block) {
  return block.type === "text" ? block.textSignature : block.type === "thinking" ? block.thinkingSignature : block.thoughtSignature;
}

// Pi drops whitespace-only text. Restore it only between the original parts of a matching signed reply.
function restoreWhitespace(payload: unknown, history: AssistantMessage[]) {
  const turns = (payload as { contents?: Content[] }).contents?.filter((turn) => turn.role === "model" && turn.parts?.some((p) => p.thoughtSignature));
  if (turns?.length !== history.length) return;
  turns.forEach((turn, index) => {
    const blocks = history[index]?.content;
    const parts = turn.parts;
    if (!blocks || !parts || parts.length >= blocks.length) return;
    const restored = [];
    let i = 0;
    for (const block of blocks) {
      if (block.type === "text" && !block.textSignature && !block.text.trim()) {
        if (block.text) restored.push({ text: block.text });
        continue;
      }
      if (block.type === "thinking" && !block.thinkingSignature && !block.thinking.trim()) continue;
      const part = parts[i++];
      if (!part || part.thoughtSignature !== signature(block)) return;
      restored.push(part);
    }
    if (i === parts.length) turn.parts = restored;
  });
}

export function createGeminiParts(messages: Context["messages"], options?: SimpleStreamOptions) {
  const history = messages.filter((m): m is AssistantMessage => m.role === "assistant"
    && (m.api === "google-generative-ai" || m.api === "google-vertex")
    && m.stopReason !== "error" && m.stopReason !== "aborted" && m.content.some(signature));
  const blocks: (Block | null)[] = [];
  let signed = false;
  const hooks: Pick<SimpleStreamOptions, "onPayload" | "onProviderStreamEvent"> = {
    onPayload(payload, target) {
      if (history.length) restoreWhitespace(payload, history);
      return options?.onPayload?.(payload, target);
    },
    onProviderStreamEvent(data, target) {
      // Pi coalesces adjacent text deltas and skips parts without text. Never merge across a signature.
      const candidate = (data as { candidates?: { content?: Content }[] }).candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        const sig = part.thoughtSignature;
        if (part.functionCall) blocks.push(null);
        else if (typeof part.text === "string" || (sig && !part.inlineData && !part.fileData)) {
          const text = part.text ?? "";
          const last = blocks.at(-1);
          signed ||= !!sig;
          if (part.thought) {
            if (!sig && last?.type === "thinking" && !last.thinkingSignature) last.thinking += text;
            else blocks.push({ type: "thinking", thinking: text, thinkingSignature: sig });
          } else if (!sig && last?.type === "text" && !last.textSignature) last.text += text;
          else blocks.push({ type: "text", text, textSignature: sig });
        }
      }
      return options?.onProviderStreamEvent?.(data, target);
    },
  };
  function finish(message: AssistantMessage) {
    if (!signed) return;
    // Keep Pi's tool calls and IDs, even when it omitted a preceding empty text part.
    const tools = message.content.filter((block) => block.type === "toolCall");
    let i = 0;
    const content = blocks.map((block) => block ?? tools[i++]);
    if (i === tools.length && content.every((block) => block !== undefined)) message.content = content;
  }
  return { hooks, finish };
}
