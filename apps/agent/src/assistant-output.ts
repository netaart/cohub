export const EMPTY_ASSISTANT_MESSAGE_ERROR = "LLM returned an empty assistant message after streaming completed.";

type AssistantBlock = {
  type: string;
  text?: string;
  thinking?: string;
  redacted?: boolean;
  signature?: string;
  thinkingSignature?: string;
};

export function hasAssistantOutput(content: readonly AssistantBlock[]): boolean {
  return content.some((block) => {
    if (block.type === "text") return Boolean(block.text?.length);
    if (block.type === "thinking") return Boolean(block.thinking || block.redacted || block.thinkingSignature || block.signature);
    return true;
  });
}
