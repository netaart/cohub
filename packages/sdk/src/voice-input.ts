import type { CohubEnvironment } from "./environment.js";
import { resolveVoiceCallWebsocketUrl, resolveVoiceInputWebsocketUrl } from "./environment.js";
import { VoiceCall, type VoiceCallCallbacks, type VoiceCallSetup } from "./voice-call.js";

export type VoiceInputEvent = {
  type: string;
  requestId?: string | null;
  payload?: Record<string, unknown>;
};

export type VoiceInputCallbacks = {
  onListening?: () => void;
  onLevel?: (level: number) => void;
  onPartial?: (text: string) => void;
  onFinal?: (text: string) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
};

export type VoiceInputClientOptions = {
  env?: CohubEnvironment;
  url?: string;
  getAccessToken?: (options?: { forceRefresh?: boolean }) => Promise<string | null> | string | null;
  WebSocketImpl?: WebSocketConstructor;
  connectionTimeoutMs?: number;
  idleConnectionTimeoutMs?: number;
  callbacks?: VoiceInputCallbacks;
};

export type VoiceInputCreateOptions = Omit<VoiceInputClientOptions, "callbacks">;

export type WebSocketLike = {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
};

export type WebSocketConstructor = new (url: string) => WebSocketLike;

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_MS = 200;
const CHUNK_SAMPLES = (TARGET_SAMPLE_RATE * CHUNK_MS) / 1000;
const PROCESSOR_BUFFER_SIZE = 2048;
const DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;
const DEFAULT_IDLE_CONNECTION_TIMEOUT_MS = 30 * 60_000;
const PREPARED_IDLE_CONNECTION_TIMEOUT_MS = 2 * 60_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const STALE_CONNECTION_MS = HEARTBEAT_INTERVAL_MS * 2;
const STOP_TIMEOUT_MS = 5_000;
const WEBSOCKET_OPEN = 1;

type Timer = ReturnType<typeof globalThis.setTimeout>;

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
};

type AudioCapture = {
  audioContext: AudioContext;
  stream: MediaStream | null;
  source: MediaStreamAudioSourceNode | null;
  processor: ScriptProcessorNode | null;
};

type VoiceSession = {
  requestId: string;
  callbacks: VoiceInputCallbacks;
  capture: AudioCapture | null;
  pendingSamples: number[];
  pendingAudio: string[];
  asrRequested: boolean;
  asrStarted: boolean;
  asrStartWaiter: Deferred | null;
  started: Promise<void> | null;
  previous: Promise<void> | null;
  ended: Deferred;
  stopRequested: boolean;
  stopTimer: Timer | null;
};

class UnauthorizedError extends Error {
  constructor() {
    super("Sign in again to use voice input");
  }
}

const createDeferred = (): Deferred => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
};

const createRequestId = () =>
  globalThis.crypto?.randomUUID?.() ?? `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const getDefaultWebSocket = (): WebSocketConstructor => {
  const WebSocketImpl = globalThis.WebSocket;
  if (!WebSocketImpl) throw new Error("WebSocket is not available in this environment");
  return WebSocketImpl;
};

const getDefaultAudioContext = () => {
  const context = globalThis as typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };
  return context.AudioContext ?? context.webkitAudioContext;
};

const isMicrophoneGranted = async () => {
  try {
    const status = await globalThis.navigator?.permissions?.query({ name: "microphone" as PermissionName });
    return status?.state === "granted";
  } catch {
    return false;
  }
};

const encodeBase64 = (bytes: Uint8Array) => {
  if (typeof btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
    return btoa(binary);
  }
  const maybeBuffer = (globalThis as typeof globalThis & {
    Buffer?: { from(input: Uint8Array): { toString(encoding: "base64"): string } };
  }).Buffer;
  if (maybeBuffer) return maybeBuffer.from(bytes).toString("base64");
  throw new Error("Base64 encoding is not available in this environment");
};

const floatToPcm16 = (samples: Float32Array) => {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Uint8Array(buffer);
};

const resampleTo16k = (input: Float32Array, inputSampleRate: number) => {
  if (inputSampleRate === TARGET_SAMPLE_RATE) return input;
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const index = i * ratio;
    const left = Math.floor(index);
    const right = Math.min(left + 1, input.length - 1);
    const weight = index - left;
    output[i] = (input[left] ?? 0) * (1 - weight) + (input[right] ?? 0) * weight;
  }
  return output;
};

const rootMeanSquare = (samples: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += (samples[i] ?? 0) ** 2;
  return samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
};

const getErrorCode = (event: VoiceInputEvent) => {
  const code = event.payload?.code;
  return typeof code === "string" ? code : null;
};

const getErrorMessage = (event: VoiceInputEvent) => {
  const message = event.payload?.message;
  return typeof message === "string" ? message : "Voice input failed";
};

export class VoiceInputClient {
  private readonly url: string;
  private readonly getAccessToken?: VoiceInputClientOptions["getAccessToken"];
  private readonly WebSocketImpl: WebSocketConstructor;
  private readonly connectionTimeoutMs: number;
  private readonly idleConnectionTimeoutMs: number;
  private readonly callbacks: VoiceInputCallbacks;

  private socket: WebSocketLike | null = null;
  private authenticated = false;
  private connectPromise: Promise<void> | null = null;
  private authWaiter: Deferred | null = null;
  private heartbeatTimer: ReturnType<typeof globalThis.setInterval> | null = null;
  private awaitingPong = false;
  private lastMessageAt = 0;
  private hasRunSession = false;
  private idleCloseTimer: Timer | null = null;
  private session: VoiceSession | null = null;
  private readonly sessions = new Set<VoiceSession>();

  constructor(options: VoiceInputClientOptions = {}) {
    this.url = resolveVoiceInputWebsocketUrl({ env: options.env, url: options.url });
    this.getAccessToken = options.getAccessToken;
    this.WebSocketImpl = options.WebSocketImpl ?? getDefaultWebSocket();
    this.connectionTimeoutMs = options.connectionTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUT_MS;
    this.idleConnectionTimeoutMs = options.idleConnectionTimeoutMs ?? DEFAULT_IDLE_CONNECTION_TIMEOUT_MS;
    this.callbacks = options.callbacks ?? {};
  }

  prepare() {
    return this.connect();
  }

  start(callbacks: VoiceInputCallbacks = this.callbacks): Promise<void> {
    const current = this.session;
    if (current && !current.stopRequested) return current.started ?? Promise.resolve();
    const session: VoiceSession = {
      requestId: createRequestId(),
      callbacks,
      capture: null,
      pendingSamples: [],
      pendingAudio: [],
      asrRequested: false,
      asrStarted: false,
      asrStartWaiter: null,
      started: null,
      previous: current?.ended.promise ?? null,
      ended: createDeferred(),
      stopRequested: false,
      stopTimer: null,
    };
    this.session = session;
    this.sessions.add(session);
    this.clearIdleCloseTimer();
    session.started = this.runSession(session);
    return session.started;
  }

  private async runSession(session: VoiceSession) {
    try {
      const microphone = this.startCapture(session);
      await Promise.all([microphone, this.startAsr(session, microphone)]);
    } catch (error) {
      if (!this.sessions.has(session)) return;
      this.endSession(session, { cancel: true, notify: false });
      throw error;
    }
  }

  stop() {
    const session = this.session;
    if (!session || session.stopRequested) return;
    session.stopRequested = true;
    if (session.pendingSamples.length > 0) this.sendAudio(session, new Float32Array(session.pendingSamples.splice(0)));
    this.releaseCapture(session);
    if (session.asrStarted) this.sendStop(session);
  }

  cancel() {
    for (const session of [...this.sessions]) this.endSession(session, { cancel: true });
  }

  close() {
    this.cancel();
    this.clearIdleCloseTimer();
    this.closeSocket();
  }

  private async startCapture(session: VoiceSession) {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices?.getUserMedia) throw new Error("Microphone input is not available in this environment");
    const AudioContextImpl = getDefaultAudioContext();
    if (!AudioContextImpl) throw new Error("AudioContext is not available in this environment");

    // Create and resume the context before any await so it stays inside the user gesture.
    const capture: AudioCapture = { audioContext: new AudioContextImpl(), stream: null, source: null, processor: null };
    session.capture = capture;
    const resumed = capture.audioContext.resume().catch(() => undefined);

    capture.stream = await mediaDevices.getUserMedia({ audio: { channelCount: 1 } }).catch((error: unknown) => {
      this.releaseCapture(session);
      throw error;
    });
    await resumed;
    if (session.capture !== capture || session.stopRequested || !this.sessions.has(session)) {
      this.stopCapture(capture);
      return;
    }

    const { audioContext } = capture;
    capture.source = audioContext.createMediaStreamSource(capture.stream);
    capture.processor = audioContext.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
    capture.processor.onaudioprocess = (event) => {
      this.handleAudio(session, event.inputBuffer.getChannelData(0), audioContext.sampleRate);
    };
    capture.source.connect(capture.processor);
    capture.processor.connect(audioContext.destination);
    session.callbacks.onListening?.();
  }

  private async startAsr(session: VoiceSession, microphone: Promise<void>) {
    const [granted] = await Promise.all([isMicrophoneGranted(), this.connect()]);
    if (!granted) await microphone;
    await session.previous;
    if (!this.sessions.has(session)) return;
    await this.connect();
    if (!this.sessions.has(session)) return;
    if (this.socket?.readyState !== WEBSOCKET_OPEN) throw new Error("Voice connection closed. Try again.");

    const waiter = createDeferred();
    session.asrStartWaiter = waiter;
    session.asrRequested = true;
    this.send({ type: "asr.start", requestId: session.requestId });
    await this.withConnectionTimeout(waiter.promise);
  }

  private handleAudio(session: VoiceSession, samples: Float32Array, sampleRate: number) {
    if (!this.sessions.has(session) || session.stopRequested) return;
    session.callbacks.onLevel?.(rootMeanSquare(samples));
    const resampled = resampleTo16k(samples, sampleRate);
    for (const sample of resampled) session.pendingSamples.push(sample);
    while (session.pendingSamples.length >= CHUNK_SAMPLES) {
      this.sendAudio(session, new Float32Array(session.pendingSamples.splice(0, CHUNK_SAMPLES)));
    }
  }

  private sendAudio(session: VoiceSession, samples: Float32Array) {
    const audio = encodeBase64(floatToPcm16(samples));
    if (!session.asrStarted) {
      session.pendingAudio.push(audio);
      return;
    }
    this.send({ type: "asr.audio", requestId: session.requestId, payload: { audio } });
  }

  private flushPendingAudio(session: VoiceSession) {
    for (const audio of session.pendingAudio.splice(0)) {
      this.send({ type: "asr.audio", requestId: session.requestId, payload: { audio } });
    }
  }

  private sendStop(session: VoiceSession) {
    this.flushPendingAudio(session);
    this.send({ type: "asr.stop", requestId: session.requestId });
    session.stopTimer = globalThis.setTimeout(
      () => this.endSession(session, { cancel: true, error: "Voice input timed out. Try again." }),
      STOP_TIMEOUT_MS,
    );
  }

  private endSession(session: VoiceSession, options: { cancel?: boolean; error?: string; notify?: boolean } = {}) {
    if (!this.sessions.has(session)) return;
    this.sessions.delete(session);
    if (this.session === session) this.session = null;
    session.ended.resolve();
    if (session.stopTimer) globalThis.clearTimeout(session.stopTimer);
    session.asrStartWaiter?.reject(new Error("Voice input ended"));
    session.asrStartWaiter = null;
    if (options.cancel && session.asrRequested) this.send({ type: "asr.cancel", requestId: session.requestId });
    this.releaseCapture(session);
    session.pendingSamples = [];
    session.pendingAudio = [];
    if (options.error) session.callbacks.onError?.(options.error);
    if (options.notify !== false) session.callbacks.onDone?.();
    if (this.socket && this.sessions.size === 0) this.scheduleIdleClose();
  }

  private releaseCapture(session: VoiceSession) {
    const capture = session.capture;
    session.capture = null;
    if (capture) this.stopCapture(capture);
  }

  private stopCapture(capture: AudioCapture) {
    if (capture.processor) capture.processor.onaudioprocess = null;
    capture.processor?.disconnect();
    capture.source?.disconnect();
    capture.stream?.getTracks().forEach((track) => {
      track.stop();
    });
    void capture.audioContext.close().catch(() => undefined);
  }

  private connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    if (this.socket?.readyState === WEBSOCKET_OPEN && this.authenticated) {
      if ([...this.sessions].some((session) => session.asrRequested) || Date.now() - this.lastMessageAt < STALE_CONNECTION_MS) return Promise.resolve();
      this.closeSocket();
    }
    this.connectPromise = this.withConnectionTimeout(this.openAndAuthenticate())
      .catch((error: unknown) => {
        this.closeSocket();
        throw error;
      })
      .finally(() => {
        this.connectPromise = null;
      });
    return this.connectPromise;
  }

  private async openAndAuthenticate() {
    const [socket, token] = await Promise.all([this.openSocket(), this.readAccessToken(false)]);
    try {
      await this.authenticate(socket, token);
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) throw error;
      await this.authenticate(socket, await this.readAccessToken(true));
    }
    this.startHeartbeat();
    if (this.sessions.size === 0) this.scheduleIdleClose();
  }

  private async readAccessToken(forceRefresh: boolean) {
    const token = await this.getAccessToken?.({ forceRefresh });
    if (!token) throw new Error("Sign in to use voice input");
    return token;
  }

  private async authenticate(socket: WebSocketLike, token: string) {
    if (this.socket !== socket) throw new Error("Voice connection closed");
    this.authWaiter?.reject(new Error("Voice authentication superseded"));
    const waiter = createDeferred();
    this.authWaiter = waiter;
    this.send({ type: "auth", payload: { token } });
    await waiter.promise;
  }

  private openSocket() {
    this.closeSocket();
    const socket = new this.WebSocketImpl(this.url);
    this.socket = socket;
    this.hasRunSession = false;

    return new Promise<WebSocketLike>((resolve, reject) => {
      socket.onopen = () => resolve(socket);
      socket.onerror = () => reject(new Error("Voice service unavailable"));
      socket.onclose = (event) => {
        reject(new Error(event.reason || "Voice connection closed"));
        this.handleConnectionLost(socket);
      };
      socket.onmessage = (event) => {
        if (this.socket !== socket) return;
        this.awaitingPong = false;
        this.lastMessageAt = Date.now();
        let message: VoiceInputEvent;
        try {
          message = JSON.parse(String(event.data)) as VoiceInputEvent;
        } catch {
          this.handleConnectionLost(socket, "Voice service sent invalid data. Try again.");
          socket.close();
          return;
        }
        this.handleMessage(message);
      };
    });
  }

  private handleMessage(message: VoiceInputEvent) {
    if (message.type === "system.auth.ok") {
      this.authenticated = true;
      this.authWaiter?.resolve();
      this.authWaiter = null;
      return;
    }

    if (message.type === "asr.error" && !this.authenticated && getErrorCode(message) === "UNAUTHORIZED") {
      this.authWaiter?.reject(new UnauthorizedError());
      this.authWaiter = null;
      return;
    }

    const requestId = typeof message.requestId === "string" ? message.requestId : null;
    const session = requestId
      ? [...this.sessions].find((candidate) => candidate.requestId === requestId)
      : this.session;
    if (!session) return;
    const text = typeof message.payload?.text === "string" ? message.payload.text : "";

    switch (message.type) {
      case "asr.started":
        session.asrStarted = true;
        this.hasRunSession = true;
        if (session.stopRequested) this.sendStop(session);
        else this.flushPendingAudio(session);
        session.asrStartWaiter?.resolve();
        session.asrStartWaiter = null;
        return;
      case "asr.partial":
        session.callbacks.onPartial?.(text);
        return;
      case "asr.final":
        session.callbacks.onFinal?.(text);
        return;
      case "asr.error":
        if (session.asrStartWaiter) {
          session.asrStartWaiter.reject(new Error(getErrorMessage(message)));
          session.asrStartWaiter = null;
          return;
        }
        session.callbacks.onError?.(getErrorMessage(message));
        return;
      case "asr.done":
        this.endSession(session);
        return;
    }
  }

  private handleConnectionLost(socket: WebSocketLike, error = "Voice connection closed. Try again.") {
    if (this.socket !== socket) return;
    this.socket = null;
    this.authenticated = false;
    this.stopHeartbeat();
    this.clearIdleCloseTimer();
    this.authWaiter?.reject(new Error("Voice connection closed"));
    this.authWaiter = null;

    for (const session of [...this.sessions]) {
      if (session.asrStartWaiter) {
        session.asrStartWaiter.reject(new Error(error));
        session.asrStartWaiter = null;
      } else if (session.asrStarted) {
        this.endSession(session, { error });
      }
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.awaitingPong = false;
    this.heartbeatTimer = globalThis.setInterval(() => {
      const socket = this.socket;
      if (!socket) return;
      if (this.awaitingPong) {
        this.handleConnectionLost(socket);
        socket.close();
        return;
      }
      this.awaitingPong = true;
      this.send({ type: "ping" });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) globalThis.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private async withConnectionTimeout<T>(promise: Promise<T>) {
    let timeout: Timer | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timeout = globalThis.setTimeout(
            () => reject(new Error("Voice connection timed out")),
            this.connectionTimeoutMs,
          );
        }),
      ]);
    } finally {
      if (timeout) globalThis.clearTimeout(timeout);
    }
  }

  private send(message: Record<string, unknown>) {
    if (this.socket?.readyState === WEBSOCKET_OPEN) this.socket.send(JSON.stringify(message));
  }

  private scheduleIdleClose() {
    this.clearIdleCloseTimer();
    if (!this.socket || this.idleConnectionTimeoutMs <= 0) return;
    const timeout = this.hasRunSession
      ? this.idleConnectionTimeoutMs
      : Math.min(this.idleConnectionTimeoutMs, PREPARED_IDLE_CONNECTION_TIMEOUT_MS);
    this.idleCloseTimer = globalThis.setTimeout(() => {
      if (this.sessions.size === 0) this.closeSocket();
    }, timeout);
  }

  private clearIdleCloseTimer() {
    if (this.idleCloseTimer) globalThis.clearTimeout(this.idleCloseTimer);
    this.idleCloseTimer = null;
  }

  private closeSocket() {
    const socket = this.socket;
    this.socket = null;
    this.authenticated = false;
    this.stopHeartbeat();
    this.authWaiter?.reject(new Error("Voice connection closed"));
    this.authWaiter = null;
    socket?.close();
  }
}

export class VoiceApi {
  constructor(private readonly defaults: VoiceInputCreateOptions = {}) {}

  /** Starts a voice call, in a Session or on its own. Call it from a user gesture so the browser allows audio. */
  startCall(options: VoiceCallCallbacks & VoiceCallSetup) {
    const { getAccessToken } = this.defaults;
    return new VoiceCall({
      ...options,
      url: resolveVoiceCallWebsocketUrl({ env: this.defaults.env, url: this.defaults.url }),
      getAccessToken: (tokenOptions) => getAccessToken?.(tokenOptions) ?? null,
    });
  }

  createInputClient(callbacks: VoiceInputCallbacks = {}, options: VoiceInputCreateOptions = {}) {
    return new VoiceInputClient({
      ...this.defaults,
      ...options,
      callbacks,
    });
  }
}

export const createVoiceInputClient = (options?: VoiceInputClientOptions) => new VoiceInputClient(options);
