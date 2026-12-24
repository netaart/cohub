import { VOICE_CALL_LIMITS, VOICE_CALL_RESERVED_TOOLS, type VoiceCallServerMessage, type VoiceCallTool } from "@cohub/protocol";
import * as z from "zod";
import type { SeeduplexTool, SeeduplexToolCall } from "./seeduplex.js";

const RESULT_TIMEOUT_MS = 15_000;
const RESERVED = new Set<string>(VOICE_CALL_RESERVED_TOOLS);

export const voiceCallToolsSchema = z.array(z.object({
  name: z.string().regex(/^[A-Za-z_][\w-]{0,63}$/).refine((name) => !RESERVED.has(name), "reserved tool name"),
  description: z.string().trim().min(1).max(VOICE_CALL_LIMITS.toolDescription),
  parameters: z.record(z.string(), z.unknown()).optional()
    .refine((parameters) => !parameters || JSON.stringify(parameters).length <= VOICE_CALL_LIMITS.toolParameters, "tool parameters are too large"),
}))
  .max(VOICE_CALL_LIMITS.tools)
  .refine((tools) => new Set(tools.map((tool) => tool.name)).size === tools.length, "tool names must be unique");

const clip = (text: string) => text.length > VOICE_CALL_LIMITS.toolResult ? `${text.slice(0, VOICE_CALL_LIMITS.toolResult)}…` : text;

/** The model stays silent until every call has a result, so each one is always answered. */
export class ClientTools {
  private readonly pending = new Map<string, (output: string) => void>();

  constructor(private tools: VoiceCallTool[], private readonly send: (message: VoiceCallServerMessage) => void) {}

  get definitions(): SeeduplexTool[] {
    return this.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters ?? { type: "object", properties: {} },
    }));
  }

  has(name: string) {
    return this.tools.some((tool) => tool.name === name);
  }

  replace(tools: VoiceCallTool[]) {
    this.tools = tools;
  }

  call(call: SeeduplexToolCall) {
    return new Promise<string>((resolve) => {
      const timer = setTimeout(() => this.settle(call.callId, "The app did not answer in time."), RESULT_TIMEOUT_MS);
      this.pending.set(call.callId, (output) => {
        clearTimeout(timer);
        resolve(clip(output));
      });
      this.send({ type: "tool.call", callId: call.callId, name: call.name, arguments: call.arguments });
    });
  }

  settle(callId: string, output: string) {
    const resolve = this.pending.get(callId);
    this.pending.delete(callId);
    resolve?.(output);
  }

  close() {
    for (const callId of [...this.pending.keys()]) this.settle(callId, "The call ended.");
  }
}
