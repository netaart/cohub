export const VOICE_CALL_INPUT_SAMPLE_RATE = 16_000;
export const VOICE_CALL_OUTPUT_SAMPLE_RATE = 24_000;

export type VoiceCallContextItem = { role: "user" | "assistant"; text: string };

export type VoiceCallAgentStatus = "running" | "completed" | "failed" | "stopped";

export type VoiceCallClientMessage =
  | { type: "start"; token: string; spaceId: string; sessionId: string }
  | { type: "mute"; muted: boolean }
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
  | { type: "error"; code: VoiceCallErrorCode; message: string }
  | { type: "ended" };
