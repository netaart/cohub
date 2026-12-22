export const VOICE_CALL_INPUT_SAMPLE_RATE = 16_000;
export const VOICE_CALL_OUTPUT_SAMPLE_RATE = 24_000;

export const VOICE_CALL_VOICES = [
  "zh_female_vv_jupiter_bigtts",
  "zh_female_vv_uranus_bigtts",
  "zh_female_xiaohe_uranus_bigtts",
  "zh_male_m191_uranus_bigtts",
  "zh_male_taocheng_uranus_bigtts",
  "en_male_tim_uranus_bigtts",
  "en_female_dacey_uranus_bigtts",
  "en_female_stokie_uranus_bigtts",
] as const;
export type VoiceCallVoice = (typeof VOICE_CALL_VOICES)[number];

export const VOICE_CALL_LIMITS = {
  instructions: 8_000,
  contextItems: 40,
  contextText: 2_000,
  tools: 16,
  toolDescription: 1_000,
  toolParameters: 4_000,
  toolResult: 2_000,
  say: 1_000,
} as const;

export const VOICE_CALL_RESERVED_TOOLS = ["ask_agent", "check_agent"] as const;

export type VoiceCallContextItem = { role: "user" | "assistant"; text: string };

export type VoiceCallTool = { name: string; description: string; parameters?: Record<string, unknown> };

export type VoiceCallUsage = { inputText: number; inputAudio: number; inputCached: number; outputText: number; outputAudio: number };

export type VoiceCallAgentStatus = "running" | "completed" | "failed" | "stopped";

export type VoiceCallClientMessage =
  | {
      type: "start";
      token: string;
      spaceId: string;
      sessionId?: string;
      instructions?: string;
      voice?: VoiceCallVoice;
      context?: VoiceCallContextItem[];
      tools?: VoiceCallTool[];
    }
  | { type: "mute"; muted: boolean }
  | { type: "say"; text: string }
  | { type: "tools"; tools: VoiceCallTool[] }
  | { type: "tool.result"; callId: string; output: string }
  | { type: "token"; token: string }
  | { type: "end" };

export type VoiceCallErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "unavailable"
  | "time_limit"
  | "idle"
  | "replaced"
  | "bad_request";

export type VoiceCallServerMessage =
  | { type: "ready" }
  | { type: "user"; text: string; final: boolean }
  | { type: "assistant"; text: string; final: boolean }
  | { type: "interrupted" }
  | { type: "recorded"; turnId: string }
  | { type: "agent"; turnId: string; status: VoiceCallAgentStatus }
  | { type: "tool.call"; callId: string; name: string; arguments: string }
  | { type: "token" }
  | { type: "error"; code: VoiceCallErrorCode; message: string }
  | { type: "ended" };
