import {
  VOICE_CALL_INPUT_SAMPLE_RATE,
  VOICE_CALL_LIMITS,
  VOICE_CALL_OUTPUT_SAMPLE_RATE,
  type VoiceCallAgentStatus,
  type VoiceCallClientMessage,
  type VoiceCallContextItem,
  type VoiceCallErrorCode,
  type VoiceCallServerMessage,
  type VoiceCallTool,
  type VoiceCallVoice,
} from "@cohub/protocol";

export { VOICE_CALL_VOICES } from "@cohub/protocol";
export type { VoiceCallAgentStatus, VoiceCallContextItem, VoiceCallErrorCode, VoiceCallVoice } from "@cohub/protocol";

export type VoiceCallState = "connecting" | "live" | "ended";

export type VoiceCallCallbacks = {
  onState?: (state: VoiceCallState) => void;
  onUserText?: (text: string, final: boolean) => void;
  onAssistantText?: (text: string, final: boolean) => void;
  onRecorded?: (turnId: string) => void;
  onAgent?: (turnId: string, status: VoiceCallAgentStatus) => void;
  onSpeaking?: (speaking: boolean) => void;
  onLevel?: (level: number) => void;
  onError?: (error: { code: VoiceCallErrorCode | "microphone" | "microphone_denied" | "connection"; message: string }) => void;
};

export type VoiceCallToolHandler = {
  description: string;
  parameters?: Record<string, unknown>;
  run: (args: Record<string, unknown>) => unknown;
};

export type VoiceCallTools = Record<string, VoiceCallToolHandler>;

export type VoiceCallSetup = {
  spaceId: string;
  /** Omit for a call that keeps nothing but usage. */
  sessionId?: string;
  instructions?: string;
  voice?: VoiceCallVoice;
  context?: VoiceCallContextItem[];
  tools?: VoiceCallTools;
};

export type VoiceCallOptions = VoiceCallCallbacks & VoiceCallSetup & {
  url: string;
  getAccessToken: (options?: { forceRefresh?: boolean }) => Promise<string | null> | string | null;
};

const toolDefinitions = (tools: VoiceCallTools = {}): VoiceCallTool[] =>
  Object.entries(tools).map(([name, { description, parameters }]) => ({ name, description, ...(parameters ? { parameters } : {}) }));

const toolOutput = (value: unknown) => {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "done";
  return text.length > VOICE_CALL_LIMITS.toolResult ? `${text.slice(0, VOICE_CALL_LIMITS.toolResult)}…` : text;
};

const PLAYBACK_LEAD_SECONDS = 0.05;
const FRAME_SAMPLES = VOICE_CALL_INPUT_SAMPLE_RATE / 50;

const CAPTURE_WORKLET = `
class VoiceCallCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / ${VOICE_CALL_INPUT_SAMPLE_RATE};
    this.position = 0;
    this.previous = 0;
    this.frame = new Int16Array(${FRAME_SAMPLES});
    this.length = 0;
    this.energy = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    while (this.position < input.length) {
      const index = Math.floor(this.position);
      const weight = this.position - index;
      const left = index === 0 ? this.previous : input[index - 1];
      const sample = Math.max(-1, Math.min(1, left + (input[index] - left) * weight));
      this.frame[this.length++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      this.energy += sample * sample;
      if (this.length === this.frame.length) {
        const level = Math.min(1, Math.sqrt(this.energy / this.length) * 4);
        this.port.postMessage({ pcm: this.frame.buffer, level }, [this.frame.buffer]);
        this.frame = new Int16Array(${FRAME_SAMPLES});
        this.length = 0;
        this.energy = 0;
      }
      this.position += this.step;
    }
    this.position -= input.length;
    this.previous = input[input.length - 1];
    return true;
  }
}
registerProcessor("voice-call-capture", VoiceCallCapture);
`;

const getAudioContext = () => {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  return scope.AudioContext ?? scope.webkitAudioContext;
};

export class VoiceCall {
  private readonly audioContext: AudioContext;
  private socket: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private capture: AudioWorkletNode | null = null;
  private readonly playing = new Set<AudioBufferSourceNode>();
  private playhead = 0;
  private live = false;
  private muted = false;
  private state: VoiceCallState = "connecting";
  private failed = false;
  private tools: VoiceCallTools;
  private readonly unsaid: string[] = [];

  constructor(private readonly options: VoiceCallOptions) {
    this.tools = options.tools ?? {};
    const AudioContextImpl = getAudioContext();
    if (!AudioContextImpl) throw new Error("Audio is not available in this environment");
    this.audioContext = new AudioContextImpl({ latencyHint: "interactive" });
    void this.audioContext.resume().catch(() => undefined);
    void this.start();
  }

  get isMuted() {
    return this.muted;
  }

  setMuted(muted: boolean) {
    if (this.muted === muted) return;
    this.muted = muted;
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted;
    this.send({ type: "mute", muted });
  }

  end() {
    if (this.state === "ended") return;
    this.send({ type: "end" });
    this.finish();
  }

  /** Speaks this text word for word once nobody is talking. */
  say(text: string) {
    if (this.live) this.send({ type: "say", text });
    else this.unsaid.push(text);
  }

  setTools(tools: VoiceCallTools) {
    this.tools = tools;
    this.send({ type: "tools", tools: toolDefinitions(tools) });
  }

  private async start() {
    try {
      const [token] = await Promise.all([this.options.getAccessToken(), this.startMicrophone()]);
      if (this.state === "ended") return;
      if (!token) return this.fail({ code: "unauthorized", message: "Sign in again to start a call" });
      this.connect(token);
    } catch (error) {
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      this.fail({ code: denied ? "microphone_denied" : "microphone", message: error instanceof Error ? error.message : "Microphone is unavailable" });
    }
  }

  private async startMicrophone() {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices?.getUserMedia) throw new Error("Microphone input is not available in this environment");
    const workletUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "text/javascript" }));
    const granted = mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then((stream) => {
        this.stream = stream;
        if (this.state === "ended") for (const track of stream.getTracks()) track.stop();
        return stream;
      });
    const [stream] = await Promise.all([
      granted,
      this.audioContext.audioWorklet.addModule(workletUrl).finally(() => URL.revokeObjectURL(workletUrl)),
    ]);
    if (this.state === "ended") return;
    for (const track of stream.getAudioTracks()) track.enabled = !this.muted;
    const capture = new AudioWorkletNode(this.audioContext, "voice-call-capture");
    capture.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      if (this.muted) return;
      this.options.onLevel?.(data.level);
      if (this.live && this.socket?.readyState === WebSocket.OPEN) this.socket.send(data.pcm);
    };
    this.audioContext.createMediaStreamSource(stream).connect(capture).connect(this.audioContext.destination);
    this.capture = capture;
  }

  private connect(token: string) {
    const socket = new WebSocket(this.options.url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => {
      const { spaceId, sessionId, instructions, voice, context } = this.options;
      this.send({ type: "start", token, spaceId, sessionId, instructions, voice, context, tools: toolDefinitions(this.tools) });
      if (this.muted) this.send({ type: "mute", muted: true });
    };
    socket.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (typeof event.data === "string") this.handle(JSON.parse(event.data) as VoiceCallServerMessage);
      else this.play(event.data);
    };
    socket.onclose = () => {
      if (this.state === "connecting") this.report({ code: "connection", message: "Could not connect the call. Try again." });
      this.finish();
    };
  }

  private handle(message: VoiceCallServerMessage) {
    switch (message.type) {
      case "ready":
        this.live = true;
        this.setState("live");
        for (const text of this.unsaid.splice(0)) this.send({ type: "say", text });
        return;
      case "user":
        this.options.onUserText?.(message.text, message.final);
        return;
      case "assistant":
        this.options.onAssistantText?.(message.text, message.final);
        return;
      case "interrupted":
        this.flushPlayback();
        return;
      case "recorded":
        this.options.onRecorded?.(message.turnId);
        return;
      case "agent":
        this.options.onAgent?.(message.turnId, message.status);
        return;
      case "tool.call":
        void this.runTool(message.name, message.arguments).then((output) => this.send({ type: "tool.result", callId: message.callId, output }));
        return;
      case "token":
        void Promise.resolve(this.options.getAccessToken({ forceRefresh: true })).then((token) => {
          if (token) this.send({ type: "token", token });
        }, () => undefined);
        return;
      case "error":
        this.report({ code: message.code, message: message.message });
        return;
      case "ended":
        this.finish();
        return;
    }
  }

  private async runTool(name: string, args: string) {
    const tool = this.tools[name];
    if (!tool) return `Unknown tool: ${name}`;
    try {
      const parsed: unknown = args ? JSON.parse(args) : {};
      return toolOutput(await tool.run(parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {}));
    } catch (error) {
      return toolOutput(`The tool failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private play(data: ArrayBuffer) {
    const pcm = new Int16Array(data);
    if (!pcm.length || this.state === "ended") return;
    const buffer = this.audioContext.createBuffer(1, pcm.length, VOICE_CALL_OUTPUT_SAMPLE_RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i += 1) channel[i] = (pcm[i] ?? 0) / 0x8000;
    const source = this.audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.audioContext.destination);
    const startAt = Math.max(this.playhead, this.audioContext.currentTime + PLAYBACK_LEAD_SECONDS);
    source.start(startAt);
    this.playhead = startAt + buffer.duration;
    if (!this.playing.size) this.options.onSpeaking?.(true);
    this.playing.add(source);
    source.onended = () => {
      this.playing.delete(source);
      if (!this.playing.size) this.options.onSpeaking?.(false);
    };
  }

  private flushPlayback() {
    for (const source of this.playing) {
      source.onended = null;
      source.stop();
    }
    if (this.playing.size) this.options.onSpeaking?.(false);
    this.playing.clear();
    this.playhead = 0;
  }

  private send(message: VoiceCallClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private report(error: Parameters<NonNullable<VoiceCallCallbacks["onError"]>>[0]) {
    if (this.failed) return;
    this.failed = true;
    this.options.onError?.(error);
  }

  private fail(error: Parameters<NonNullable<VoiceCallCallbacks["onError"]>>[0]) {
    this.report(error);
    this.finish();
  }

  private setState(state: VoiceCallState) {
    if (this.state === state) return;
    this.state = state;
    this.options.onState?.(state);
  }

  private finish() {
    if (this.state === "ended") return;
    this.live = false;
    this.setState("ended");
    this.flushPlayback();
    this.capture?.port.close();
    this.capture?.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
    void this.audioContext.close().catch(() => undefined);
  }
}
