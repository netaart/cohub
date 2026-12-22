import WebSocket, { type RawData } from "ws";
import type { VoiceCallContextItem, VoiceCallUsage } from "@cohub/protocol";

const FRAME_BYTES = 640;
const CLOSE_TIMEOUT_MS = 3_000;
const USAGE_GRACE_MS = 6_000;

export type SeeduplexUsage = VoiceCallUsage;

export type SeeduplexTool = { type: "function"; name: string; description: string; parameters: Record<string, unknown> };

export type SeeduplexToolCall = { callId: string; name: string; arguments: string };

export type SeeduplexEvent =
  | { type: "ready" }
  | { type: "user.started"; itemId: string }
  | { type: "user.text"; itemId: string; text: string; final: boolean }
  | { type: "user.failed"; itemId: string }
  | { type: "reply.started"; questionId: string; spoken: boolean }
  | { type: "reply.delta"; questionId: string; text: string }
  | { type: "reply.text"; questionId: string; text: string }
  | { type: "reply.audio"; questionId: string; audio: Buffer }
  | { type: "reply.done"; questionId: string }
  | { type: "tool.call"; calls: SeeduplexToolCall[] }
  | { type: "usage"; usage: SeeduplexUsage }
  | { type: "error"; code: string; message: string }
  | { type: "closed" };

export type SeeduplexOptions = {
  url: string;
  apiKey: string;
  connectId: string;
  model: string;
  voice: string;
  instructions?: string;
  tools: SeeduplexTool[];
  context: VoiceCallContextItem[];
};

type ServerEvent = {
  type?: string;
  item_id?: string;
  question_id?: string;
  delta?: string;
  text?: string;
  transcript?: string;
  tts_type?: string;
  items?: Array<{ call_id?: string; name?: string; arguments?: string }>;
  response?: {
    usage?: {
      input_token_details?: { text_tokens?: number; audio_tokens?: number; cached_tokens?: number };
      output_token_details?: { text_tokens?: number; audio_tokens?: number };
    };
  };
  error?: { code?: string | number; message?: string };
};

const toBuffer = (data: RawData) => Buffer.isBuffer(data)
  ? data
  : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);

const readUsage = (usage: NonNullable<ServerEvent["response"]>["usage"]): SeeduplexUsage => ({
  inputText: usage?.input_token_details?.text_tokens ?? 0,
  inputAudio: usage?.input_token_details?.audio_tokens ?? 0,
  inputCached: usage?.input_token_details?.cached_tokens ?? 0,
  outputText: usage?.output_token_details?.text_tokens ?? 0,
  outputAudio: usage?.output_token_details?.audio_tokens ?? 0,
});

export class SeeduplexSession {
  private readonly socket: WebSocket;
  private pending: Buffer = Buffer.alloc(0);
  private ready = false;
  private muted = false;
  /** Audio deltas carry no question ID; they belong to the reply whose audio started last. */
  private speakingQuestionId = "";
  private usagePending = false;
  private usageArrived: (() => void) | null = null;
  private closing: Promise<void> | null = null;
  private pendingTools: SeeduplexTool[] | null = null;
  private readonly session: Record<string, unknown>;

  constructor(options: SeeduplexOptions, private readonly onEvent: (event: SeeduplexEvent) => void) {
    this.socket = new WebSocket(options.url, {
      headers: { "X-Api-Key": options.apiKey, "X-Api-Connect-Id": options.connectId },
    });
    this.session = {
      model: options.model,
      audio: {
        input: { format: { type: "pcm", rate: 16_000 } },
        output: { format: { type: "pcm_s16le", rate: 24_000 }, voice: options.voice },
      },
      ...(options.instructions ? { instructions: options.instructions } : {}),
    };
    this.socket.once("open", () => this.send({
      type: "session.create",
      session: { ...this.session, ...(options.tools.length ? { tools: options.tools } : {}) },
      // Only `dialog_context` seeds history; context added with conversation.item.create is acknowledged but unused.
      ...(options.context.length ? { extension: { dialog: { dialog_context: options.context } } } : {}),
    }));
    this.socket.on("message", (data) => this.handle(toBuffer(data)));
    this.socket.on("error", (error) => this.onEvent({ type: "error", code: "connection", message: error.message }));
    this.socket.once("close", () => {
      this.ready = false;
      this.onEvent({ type: "closed" });
    });
  }

  appendAudio(pcm: Buffer) {
    if (!this.ready || this.muted || this.closing) return;
    this.pending = this.pending.length ? Buffer.concat([this.pending, pcm]) : pcm;
    let offset = 0;
    for (; offset + FRAME_BYTES <= this.pending.length; offset += FRAME_BYTES) {
      this.send({ type: "input_audio_buffer.append", audio: this.pending.subarray(offset, offset + FRAME_BYTES).toString("base64") });
    }
    this.pending = this.pending.subarray(offset);
  }

  setMuted(muted: boolean) {
    if (this.muted === muted) return;
    this.muted = muted;
    this.pending = Buffer.alloc(0);
    if (this.ready) this.send({ type: muted ? "input_audio_mute.commit" : "input_audio_unmute.commit" });
  }

  returnToolResult(callId: string, text: string) {
    this.send({ type: "conversation.item.create", items: [{ call_id: callId, role: "tool", content: [{ type: "input_text", text }] }] });
  }

  /** An update may overwrite the whole session, so all of it is sent again. */
  setTools(tools: SeeduplexTool[]) {
    if (this.ready) this.send({ type: "session.update", session: { ...this.session, tools } });
    else this.pendingTools = tools;
  }

  speak(text: string) {
    this.send({ type: "speech_text_buffer.commit", text });
  }

  close() {
    this.closing ??= (async () => {
      if (this.socket.readyState === WebSocket.CLOSED) return;
      if (this.ready && this.usagePending) {
        if (!this.muted) this.send({ type: "input_audio_mute.commit" });
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, USAGE_GRACE_MS);
          this.usageArrived = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      await new Promise<void>((resolve) => {
        if (this.socket.readyState === WebSocket.CLOSED) return resolve();
        this.socket.once("close", () => resolve());
        setTimeout(() => this.socket.terminate(), CLOSE_TIMEOUT_MS).unref?.();
        if (this.ready) this.send({ type: "session.close" });
        else this.socket.close();
      });
    })();
    return this.closing;
  }

  private send(event: Record<string, unknown>) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(event));
  }

  private handle(data: Buffer) {
    let event: ServerEvent;
    try {
      event = JSON.parse(data.toString("utf-8")) as ServerEvent;
    } catch {
      return;
    }
    const itemId = event.item_id ?? "";
    const questionId = event.question_id ?? "";
    switch (event.type) {
      case "session.created":
        this.ready = true;
        if (this.muted) this.send({ type: "input_audio_mute.commit" });
        if (this.pendingTools) this.setTools(this.pendingTools);
        this.pendingTools = null;
        this.onEvent({ type: "ready" });
        return;
      case "session.closed":
        this.ready = false;
        this.socket.close();
        return;
      case "conversation.item.input_audio_transcription.started":
        this.onEvent({ type: "user.started", itemId });
        return;
      case "conversation.item.input_audio_transcription.delta":
        this.onEvent({ type: "user.text", itemId, text: event.delta ?? "", final: false });
        return;
      case "conversation.item.input_audio_transcription.completed":
        this.onEvent({ type: "user.text", itemId, text: event.text ?? event.transcript ?? "", final: true });
        return;
      case "conversation.item.input_audio_transcription.failed":
        this.onEvent({ type: "user.failed", itemId });
        return;
      case "response.output_text.delta":
        this.onEvent({ type: "reply.delta", questionId, text: event.delta ?? "" });
        return;
      case "response.output_text.done":
        this.onEvent({ type: "reply.text", questionId, text: event.text ?? "" });
        return;
      case "response.output_audio.started":
        this.speakingQuestionId = questionId;
        this.usagePending = true;
        this.onEvent({ type: "reply.started", questionId, spoken: event.tts_type === "chat_tts_text" });
        return;
      case "response.output_audio.delta":
        if (event.delta) this.onEvent({ type: "reply.audio", questionId: this.speakingQuestionId, audio: Buffer.from(event.delta, "base64") });
        return;
      case "response.output_audio.done":
        this.speakingQuestionId = "";
        this.onEvent({ type: "reply.done", questionId });
        return;
      case "response.function_call_arguments.done":
        this.onEvent({
          type: "tool.call",
          calls: (event.items ?? []).flatMap((item) => item.call_id ? [{ callId: item.call_id, name: item.name ?? "", arguments: item.arguments ?? "" }] : []),
        });
        return;
      case "response.done":
        this.usagePending = false;
        this.onEvent({ type: "usage", usage: readUsage(event.response?.usage) });
        this.usageArrived?.();
        return;
      case "error":
        if (this.closing) return;
        this.onEvent({ type: "error", code: String(event.error?.code ?? "unknown"), message: event.error?.message ?? "Seeduplex error" });
        return;
    }
  }
}
