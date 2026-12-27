import {
  DISPLAY_CONTROL_CHANNEL,
  DISPLAY_CURSOR_INTERVAL_MS,
  DISPLAY_INPUT_CHANNEL,
  DISPLAY_PING_INTERVAL_MS,
  type DisplayAgentPointer,
  type DisplayClipboard,
  type DisplayControlMessage,
  type DisplayCursor,
  type DisplayScreenCursor,
  type DisplayFocus,
  type DisplayInfo,
  type DisplayInputEvent,
  type DisplayQuality,
  type DisplaySession,
  type DisplayViewerMessage,
  type RtcIceServers,
} from "@cohub/protocol";
import { type DisplayConnectionStats, type DisplayStatsCounters, readDisplayStats } from "./display-stats.js";
import { waitForIceGathering } from "./rtc/index.js";

export type { DisplayConnectionStats } from "./display-stats.js";

export type DisplayConnectionState = "connecting" | "connected" | "closed";

export type DisplayEvents = {
  state: DisplayConnectionState;
  display: DisplayInfo;
  focus: DisplayFocus | null;
  pointer: DisplayAgentPointer;
  cursors: DisplayCursor[];
  /** Where the machine's pointer is and what it looks like, if the machine does not draw it into the picture. */
  screenCursor: DisplayScreenCursor | null;
  /** The machine's clipboard text, as of its last change. */
  clipboard: DisplayClipboard | null;
  error: { code: string; message: string };
  /** The video to show from now on, or none: stills carry the picture. */
  stream: MediaStream | null;
  /** The next picture while no video shows; draw it at once, it is released right after. */
  still: ImageBitmap;
};

/** What a view needs from a connection to a screen, whichever way the picture comes. */
export interface DisplayLink {
  readonly state: DisplayConnectionState;
  readonly display: DisplayInfo | null;
  readonly focus: DisplayFocus | null;
  readonly closeReason: string | null;
  readonly control: boolean;
  readonly screenCursor?: DisplayScreenCursor | null;
  readonly clipboard?: DisplayClipboard | null;
  readonly ownClipboard?: string | null;
  readonly paused: boolean;
  readonly stream: MediaStream | null;
  on<K extends keyof DisplayEvents>(event: K, listener: (value: DisplayEvents[K]) => void): () => void;
  sendInput(events: DisplayInputEvent[]): boolean;
  sendCursor(point: { x: number; y: number } | null): void;
  requestKeyframe(): void;
  /** What gives way when the link is slow, for everyone who watches; the last one to choose decides. */
  setQuality(quality: DisplayQuality): void;
  /** Puts text on the machine's clipboard for everyone using it. */
  setClipboard?(text: string): void;
  pause(): void;
  resume(): void;
  stats(): Promise<DisplayConnectionStats>;
  close(reason?: string): void;
  /** The video is on screen: nothing else needs to carry the picture. */
  videoVisible?(): void;
  setSize?(edge: number): void;
}

export type DisplaySignaling = {
  iceServers(options: { signal?: AbortSignal }): Promise<Pick<RtcIceServers, "iceServers">>;
  openSession(body: { offer: string; control: boolean }, options: { signal?: AbortSignal }): Promise<DisplaySession>;
  closeSession(sessionId: string): Promise<unknown>;
};

export type ConnectDisplayOptions = {
  control?: boolean;
  signal?: AbortSignal;
  gatherTimeoutMs?: number;
  connectTimeoutMs?: number;
};

const DEFAULT_GATHER_TIMEOUT_MS = 2_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 20_000;
export const INPUT_BACKLOG_BYTES = 64 * 1024;
const LOST_AFTER_PINGS = 2;

/** What every connection to a screen knows about it, and whom it tells. */
export abstract class DisplayLinkState {
  protected currentState: DisplayConnectionState = "connecting";
  protected reason: string | null = null;
  protected isPaused = false;
  protected quality: DisplayQuality = "auto";
  private currentDisplay: DisplayInfo | null = null;
  private currentFocus: DisplayFocus | null = null;
  private currentScreenCursor: DisplayScreenCursor | null = null;
  private currentClipboard: DisplayClipboard | null = null;
  protected sentClipboard: string | null = null;
  private readonly listeners = new Map<keyof DisplayEvents, Set<(value: never) => void>>();

  get state(): DisplayConnectionState {
    return this.currentState;
  }

  get display(): DisplayInfo | null {
    return this.currentDisplay;
  }

  get focus(): DisplayFocus | null {
    return this.currentFocus;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  get screenCursor(): DisplayScreenCursor | null {
    return this.currentScreenCursor;
  }

  get clipboard(): DisplayClipboard | null {
    return this.currentClipboard;
  }

  /** The text this viewer last put on the machine's clipboard; the machine echoing it is not news. */
  get ownClipboard(): string | null {
    return this.sentClipboard;
  }

  get closeReason(): string | null {
    return this.currentState === "closed" ? this.reason : null;
  }

  on<K extends keyof DisplayEvents>(event: K, listener: (value: DisplayEvents[K]) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(listener as (value: never) => void);
    return () => set.delete(listener as (value: never) => void);
  }

  protected emit<K extends keyof DisplayEvents>(event: K, value: DisplayEvents[K]) {
    for (const listener of this.listeners.get(event) ?? []) (listener as (value: DisplayEvents[K]) => void)(value);
  }

  protected setDisplay(display: DisplayInfo) {
    this.currentDisplay = display;
    this.emit("display", display);
  }

  protected setFocus(focus: DisplayFocus | null = null) {
    if (sameFocus(this.currentFocus, focus)) return;
    this.currentFocus = focus;
    this.emit("focus", focus);
  }

  protected setScreenCursor(cursor: DisplayScreenCursor | null) {
    const was = this.currentScreenCursor;
    if (!was && !cursor) return;
    this.currentScreenCursor = cursor;
    this.emit("screenCursor", cursor);
  }

  protected applyClipboard(clipboard: DisplayClipboard | null) {
    if (clipboard?.text === this.sentClipboard) {
      this.sentClipboard = null;
      return;
    }
    if ((this.currentClipboard?.text ?? "") === (clipboard?.text ?? "") && !!this.currentClipboard === !!clipboard) return;
    this.currentClipboard = clipboard;
    this.emit("clipboard", clipboard);
  }

  protected markClipboard(text: string) {
    this.sentClipboard = text;
  }
}

export class DisplayConnection extends DisplayLinkState implements DisplayLink {
  readonly stream = new MediaStream();
  private sessionId: string | null = null;
  private readonly controlChannel: RTCDataChannel;
  private readonly inputChannel: RTCDataChannel | null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingId = 0;
  private lastPingAt = 0;
  private unanswered = 0;
  private rtt: number | null = null;
  private counters: DisplayStatsCounters | null = null;
  private cursorAt: { x: number; y: number } | null = null;
  private cursorSent = 0;
  private cursorTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor(
    private readonly signaling: DisplaySignaling,
    readonly control: boolean,
    private readonly pc: RTCPeerConnection,
  ) {
    super();
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.ontrack = (event) => {
      const receiver = event.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null };
      if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
      this.stream.addTrack(event.track);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") this.setState("connected");
      else if (pc.connectionState === "failed") this.close("failed");
    };
    this.controlChannel = pc.createDataChannel(DISPLAY_CONTROL_CHANNEL);
    this.controlChannel.onmessage = (event) => this.onControl(event.data);
    this.controlChannel.onopen = () => {
      if (this.isPaused) this.sendControl({ type: "pause" });
      if (this.quality !== "auto") this.sendControl({ type: "quality", quality: this.quality });
      if (this.sentClipboard !== null) this.sendControl({ type: "clipboard", clipboard: { text: this.sentClipboard } });
      this.startPings();
    };
    // Closing on purpose, from either side, sets the reason first; a bare close means the link died.
    this.controlChannel.onclose = () => this.close(this.reason ?? "lost");
    this.inputChannel = control ? pc.createDataChannel(DISPLAY_INPUT_CHANNEL) : null;
  }

  static async open(signaling: DisplaySignaling, options: ConnectDisplayOptions = {}): Promise<DisplayConnection> {
    const { iceServers } = await signaling.iceServers({ signal: options.signal });
    const pc = new RTCPeerConnection({ iceServers, bundlePolicy: "max-bundle" });
    const connection = new DisplayConnection(signaling, options.control ?? true, pc);
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await waitForIceGathering(pc, options.gatherTimeoutMs ?? DEFAULT_GATHER_TIMEOUT_MS, options.signal);
      const offer = pc.localDescription?.sdp;
      if (!offer) throw new Error("The browser produced no offer");
      const session = await signaling.openSession({ offer, control: connection.control }, { signal: options.signal });
      connection.sessionId = session.sessionId;
      await pc.setRemoteDescription({ type: "answer", sdp: session.answer });
      connection.connectTimer = setTimeout(() => connection.close("connect_timeout"), options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
      return connection;
    } catch (error) {
      connection.close("failed");
      throw error;
    }
  }

  private setState(state: DisplayConnectionState) {
    if (this.currentState === state || this.currentState === "closed") return;
    this.currentState = state;
    if (state === "connected" && this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    this.emit("state", state);
  }

  sendInput(events: DisplayInputEvent[]): boolean {
    const channel = this.inputChannel;
    if (channel?.readyState !== "open" || events.length === 0) return false;
    if (channel.bufferedAmount > INPUT_BACKLOG_BYTES && events.every((event) => event.type === "pointer" && event.action === "move")) return false;
    channel.send(JSON.stringify({ events }));
    return true;
  }

  sendCursor(point: { x: number; y: number } | null) {
    const changed = point ? this.cursorAt?.x !== point.x || this.cursorAt?.y !== point.y : this.cursorAt !== null;
    if (!changed) return;
    this.cursorAt = point;
    if (this.cursorTimer) return;
    const wait = this.cursorSent + DISPLAY_CURSOR_INTERVAL_MS - performance.now();
    if (!point || wait <= 0) return this.flushCursor();
    this.cursorTimer = setTimeout(() => this.flushCursor(), wait);
  }

  private flushCursor() {
    if (this.cursorTimer) clearTimeout(this.cursorTimer);
    this.cursorTimer = null;
    this.cursorSent = performance.now();
    this.sendControl(this.cursorAt ? { type: "cursor", ...this.cursorAt } : { type: "cursor" });
  }

  requestKeyframe() {
    this.sendControl({ type: "keyframe" });
  }

  setQuality(quality: DisplayQuality) {
    if (quality === this.quality) return;
    this.quality = quality;
    this.sendControl({ type: "quality", quality });
  }

  setClipboard(text: string) {
    this.markClipboard(text);
    if (this.controlChannel.readyState === "open") this.sendControl({ type: "clipboard", clipboard: { text } });
  }

  pause() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.sendControl({ type: "pause" });
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.counters = null;
    this.sendControl({ type: "resume" });
  }

  async stats(): Promise<DisplayConnectionStats> {
    const { stats, counters } = readDisplayStats(await this.pc.getStats(), this.counters, this.rtt);
    this.counters = counters;
    return stats;
  }

  close(reason = "closed") {
    if (this.currentState === "closed") return;
    this.reason = reason;
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.cursorTimer) clearTimeout(this.cursorTimer);
    if (this.sessionId) void this.signaling.closeSession(this.sessionId).catch(() => undefined);
    this.sessionId = null;
    for (const track of this.stream.getTracks()) track.stop();
    this.pc.close();
    this.currentState = "closed";
    this.emit("state", "closed");
  }

  private startPings() {
    this.ping();
    this.pingTimer = setInterval(() => this.ping(), DISPLAY_PING_INTERVAL_MS);
  }

  private ping() {
    if (this.controlChannel.readyState !== "open") return;
    if (this.unanswered >= LOST_AFTER_PINGS) return this.close("lost");
    this.unanswered += 1;
    this.pingId += 1;
    this.lastPingAt = performance.now();
    this.sendControl({ type: "ping", id: this.pingId });
  }

  private sendControl(message: DisplayViewerMessage) {
    if (this.controlChannel.readyState === "open") this.controlChannel.send(JSON.stringify(message));
  }

  private onControl(data: unknown) {
    if (typeof data !== "string") return;
    let message: DisplayControlMessage;
    try {
      message = JSON.parse(data) as DisplayControlMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case "ready":
      case "display":
        this.setDisplay(message.display);
        if (message.type === "ready") {
          this.setFocus(message.focus);
          this.setScreenCursor(message.cursor ?? null);
          this.applyClipboard(message.clipboard ?? null);
        }
        break;
      case "screenCursor":
        this.setScreenCursor(message.cursor ?? null);
        break;
      case "clipboard":
        this.applyClipboard(message.clipboard ?? null);
        break;
      case "focus":
        this.setFocus(message.focus);
        break;
      case "agent":
        if (message.pointer) this.emit("pointer", message.pointer);
        break;
      case "cursors":
        this.emit("cursors", message.cursors ?? []);
        break;
      case "pong":
        this.unanswered = 0;
        if (message.id === this.pingId) this.rtt = Math.round(performance.now() - this.lastPingAt);
        break;
      case "error":
        this.emit("error", { code: message.code, message: message.message });
        break;
      case "closed":
        this.sessionId = null;
        this.close(message.reason);
        break;
    }
  }
}

function sameFocus(a: DisplayFocus | null, b: DisplayFocus | null) {
  if (!a || !b) return a === b;
  return a.password === b.password && a.bounds.every((value, index) => value === b.bounds[index]);
}

export function connectDisplay(signaling: DisplaySignaling, options?: ConnectDisplayOptions) {
  return DisplayConnection.open(signaling, options);
}
