import {
  DISPLAY_PING_INTERVAL_MS,
  type DisplayControlMessage,
  type DisplayFocus,
  type DisplayInfo,
  type DisplayInputEvent,
  type RtcIceServer,
} from "@cohub/protocol";
import { DISPLAY_LIVE_PROTOCOL, DISPLAY_LIVE_TOKEN } from "@cohub/protocol/relay";
import { DisplayConnection, type DisplayConnectionState, type DisplayEvents, type DisplayLink } from "./display-session.js";
import type { DisplayConnectionStats } from "./display-stats.js";

export type RelayedDisplayTicket = { url: string; token: string; iceServers: RtcIceServer[] };

type Message =
  | DisplayControlMessage
  | { type: "answer"; session: string; sdp?: string; code?: string; message?: string };

const READY_TIMEOUT_MS = 20_000;
const ANSWER_TIMEOUT_MS = 15_000;
const LOST_AFTER_PINGS = 3;
/** Pointer moves over the relay go at most this often; the last one always goes. */
const MOVE_INTERVAL_MS = 33;
const INPUT_BACKLOG_BYTES = 64 * 1024;
/** WebRTC is tried again after these waits, and from the start once it held for a while. */
const UPGRADE_DELAYS_MS = [0, 3_000, 15_000];
const HEALTHY_MS = 30_000;
const FIRST_FRAME_MS = 1_500;
/** This many failed captures in a row, about a second each, is a screen that cannot be shown; one that was gets longer. */
const FAILED_CAPTURES = { first: 3, later: 8 };
/** Failures of the machine itself that another try would only repeat. */
const NO_VIDEO = new Set(["unavailable", "unsupported"]);

/**
 * A screen reached through the relay. Stills come at once over a WebSocket; meanwhile a WebRTC session is
 * agreed over it, and once its video shows, the stills stop. They come back whenever the video does not.
 */
export class RelayedDisplayConnection implements DisplayLink {
  readonly control = true;
  private currentState: DisplayConnectionState = "connecting";
  private currentDisplay: DisplayInfo | null = null;
  private currentFocus: DisplayFocus | null = null;
  private reason: string | null = null;
  private isPaused = false;
  private readonly listeners = new Map<keyof DisplayEvents, Set<(value: never) => void>>();
  private readonly abort = new AbortController();

  private video: DisplayConnection | null = null;
  private videoShown = false;
  private videoSince = 0;
  private attempts = 0;
  private upgrading = false;
  private upgradeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly answers = new Map<string, (message: Extract<Message, { type: "answer" }>) => void>();

  private readyTimer: ReturnType<typeof setTimeout> | null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingId = 0;
  private pingedAt = 0;
  private unanswered = 0;
  private rtt: number | null = null;

  private move: DisplayInputEvent | null = null;
  private moveTimer: ReturnType<typeof setTimeout> | null = null;
  private movedAt = 0;
  private size = 0;

  private drawing: Promise<void> = Promise.resolve();
  private counters = { at: performance.now(), bytes: 0 };
  private failedCaptures = 0;
  private still: { width: number; height: number } | null = null;

  private constructor(private readonly socket: WebSocket, private readonly iceServers: RtcIceServer[]) {
    socket.binaryType = "arraybuffer";
    socket.onmessage = ({ data }) => (typeof data === "string" ? this.onMessage(data) : this.onStill(data as ArrayBuffer));
    socket.onclose = () => this.socketGone();
    this.readyTimer = setTimeout(() => this.close("connect_timeout"), READY_TIMEOUT_MS);
  }

  static open(ticket: RelayedDisplayTicket): RelayedDisplayConnection {
    const url = ticket.url.replace(/^http/, "ws");
    return new RelayedDisplayConnection(new WebSocket(url, [DISPLAY_LIVE_PROTOCOL, `${DISPLAY_LIVE_TOKEN}${ticket.token}`]), ticket.iceServers);
  }

  get state() {
    return this.currentState;
  }
  get display() {
    return this.currentDisplay;
  }
  get focus() {
    return this.currentFocus;
  }
  get paused() {
    return this.isPaused;
  }
  get stream(): MediaStream | null {
    return this.video?.state === "connected" ? this.video.stream : null;
  }
  get closeReason() {
    return this.currentState === "closed" ? this.reason : null;
  }

  on<K extends keyof DisplayEvents>(event: K, listener: (value: DisplayEvents[K]) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set);
    set.add(listener as (value: never) => void);
    return () => set.delete(listener as (value: never) => void);
  }

  private emit<K extends keyof DisplayEvents>(event: K, value: DisplayEvents[K]) {
    for (const listener of this.listeners.get(event) ?? []) (listener as (value: DisplayEvents[K]) => void)(value);
  }

  private get online() {
    return this.socket.readyState === WebSocket.OPEN;
  }

  private tell(message: Record<string, unknown>) {
    if (this.online) this.socket.send(JSON.stringify(message));
  }

  private onMessage(data: string) {
    let message: Message;
    try {
      message = JSON.parse(data) as Message;
    } catch {
      return;
    }
    switch (message.type) {
      case "ready":
        if (this.readyTimer) clearTimeout(this.readyTimer);
        this.readyTimer = null;
        this.currentState = "connected";
        this.setDisplay(message.display);
        this.setFocus(message.focus);
        if (this.size) this.tell({ type: "size", size: this.size });
        if (this.isPaused) this.tell({ type: "pause" });
        else this.startPings();
        this.emit("state", "connected");
        void this.upgrade();
        break;
      case "display":
        this.setDisplay(message.display);
        break;
      case "focus":
        this.setFocus(message.focus);
        break;
      case "pong":
        this.unanswered = 0;
        if (message.id === this.pingId) this.rtt = Math.round(performance.now() - this.pingedAt);
        break;
      case "answer":
        this.answers.get(message.session)?.(message);
        break;
      case "error":
        if (message.code === "capture") {
          this.failedCaptures += 1;
          if (!this.videoShown && this.failedCaptures >= (this.still ? FAILED_CAPTURES.later : FAILED_CAPTURES.first)) this.close("unavailable");
        } else this.emit("error", { code: message.code, message: message.message });
        break;
      case "closed":
        this.close(message.reason);
        break;
    }
  }

  private setDisplay(display: DisplayInfo) {
    this.currentDisplay = display;
    this.emit("display", display);
  }

  private setFocus(focus: DisplayFocus | undefined) {
    this.currentFocus = focus ?? null;
    this.emit("focus", this.currentFocus);
  }

  /** Stills are decoded off the main thread, one after another, and acknowledged once drawn. */
  private onStill(data: ArrayBuffer) {
    if (data.byteLength <= 4) return;
    const id = new DataView(data).getUint32(0);
    this.counters.bytes += data.byteLength;
    this.drawing = this.drawing.then(async () => {
      if (this.currentState === "closed") return;
      const picture = await createImageBitmap(new Blob([new Uint8Array(data, 4)], { type: "image/jpeg" })).catch(() => null);
      if (picture) {
        this.failedCaptures = 0;
        this.still = { width: picture.width, height: picture.height };
        this.emit("still", picture);
        picture.close();
      }
      this.tell({ type: "drawn", id });
    });
  }

  private async upgrade() {
    if (this.upgrading || this.video || this.isPaused || !this.online || typeof RTCPeerConnection === "undefined") return;
    if (this.attempts >= UPGRADE_DELAYS_MS.length) return;
    this.attempts += 1;
    this.upgrading = true;
    const session = crypto.randomUUID();
    try {
      const video = await DisplayConnection.open({
        iceServers: async () => ({ iceServers: this.iceServers, expiresAt: "" }),
        openSession: (body) => this.offer(session, body.offer),
        closeSession: async () => undefined,
      }, { signal: this.abort.signal });
      if (this.currentState === "closed") return video.close();
      this.video = video;
      video.on("state", (state) => {
        if (state === "connected") {
          this.videoSince = performance.now();
          if (this.isPaused) video.pause();
          this.emit("stream", video.stream);
          setTimeout(() => {
            if (this.video === video && !this.videoShown) video.requestKeyframe();
          }, FIRST_FRAME_MS);
        } else if (state === "closed") this.videoGone(video);
      });
      video.on("error", (error) => this.emit("error", error));
      video.on("focus", (focus) => this.setFocus(focus ?? undefined));
      video.on("display", (display) => this.setDisplay(display));
      if (video.state === "closed") this.videoGone(video);
    } catch (error) {
      if (error instanceof NoVideoError) this.attempts = UPGRADE_DELAYS_MS.length;
      this.retryUpgrade();
    } finally {
      this.upgrading = false;
    }
  }

  private offer(session: string, sdp: string) {
    return new Promise<{ sessionId: string; answer: string }>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.answers.delete(session);
        this.abort.signal.removeEventListener("abort", gone);
      };
      const gone = () => {
        done();
        reject(new Error("The screen was closed"));
      };
      const timer = setTimeout(gone, ANSWER_TIMEOUT_MS);
      this.abort.signal.addEventListener("abort", gone, { once: true });
      this.answers.set(session, ({ sdp: answer, code, message }) => {
        done();
        if (answer) resolve({ sessionId: session, answer });
        else reject(code && NO_VIDEO.has(code) ? new NoVideoError(message) : new Error(message));
      });
      this.tell({ type: "offer", session, sdp, iceServers: this.iceServers });
    });
  }

  private retryUpgrade() {
    const delay = UPGRADE_DELAYS_MS[this.attempts];
    if (delay === undefined || this.upgradeTimer || this.currentState === "closed") return;
    this.upgradeTimer = setTimeout(() => {
      this.upgradeTimer = null;
      void this.upgrade();
    }, delay);
  }

  private videoGone(video: DisplayConnection) {
    if (this.video !== video) return;
    if (this.videoSince && performance.now() - this.videoSince > HEALTHY_MS) this.attempts = 1;
    this.video = null;
    this.videoSince = 0;
    this.videoShown = false;
    if (this.currentState === "closed") return;
    if (!this.online) return this.close("lost");
    this.emit("stream", null);
    this.failedCaptures = 0;
    if (!this.isPaused) this.resumeStills();
    this.retryUpgrade();
  }

  private socketGone() {
    // The video has a path of its own and goes on without the relay.
    if (this.currentState === "closed" || this.video?.state === "connected") return this.stopPings();
    this.close(this.reason ?? "lost");
  }

  private resumeStills() {
    this.tell({ type: "resume" });
    this.startPings();
  }

  videoVisible() {
    if (!this.video || this.videoShown) return;
    this.videoShown = true;
    this.tell({ type: "pause" });
    this.stopPings();
  }

  pause() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.video?.pause();
    if (!this.videoShown) this.tell({ type: "pause" });
    this.stopPings();
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.video?.resume();
    if (!this.videoShown) this.resumeStills();
    void this.upgrade();
  }

  requestKeyframe() {
    this.video?.requestKeyframe();
  }

  /** The longest edge the picture is shown at, in device pixels: stills are no larger. */
  setSize(edge: number) {
    const size = Math.round(edge);
    if (size <= 0 || Math.abs(size - this.size) < this.size * 0.1) return;
    this.size = size;
    this.tell({ type: "size", size });
  }

  sendInput(events: DisplayInputEvent[]): boolean {
    if (events.length === 0) return false;
    if (this.video?.state === "connected" && this.video.sendInput(events)) return true;
    if (!this.online) return false;
    const last = events.at(-1);
    if (last?.type === "pointer" && last.action === "move" && events.every((event) => event.type === "pointer" && event.action === "move")) {
      this.move = last;
      this.moveTimer ??= setTimeout(() => this.flushMove(), Math.max(0, this.movedAt + MOVE_INTERVAL_MS - performance.now()));
      return true;
    }
    this.flushMove();
    this.tell({ type: "input", events });
    return true;
  }

  private flushMove() {
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.moveTimer = null;
    const move = this.move;
    this.move = null;
    if (!move || this.socket.bufferedAmount > INPUT_BACKLOG_BYTES) return;
    this.movedAt = performance.now();
    this.tell({ type: "input", events: [move] });
  }

  sendCursor(point: { x: number; y: number } | null) {
    if (this.video?.state === "connected") this.video.sendCursor(point);
  }

  async stats(): Promise<DisplayConnectionStats> {
    if (this.video && this.videoShown) return this.video.stats();
    const { at, bytes } = this.counters;
    const now = performance.now();
    const seconds = Math.max(0.001, (now - at) / 1000);
    this.counters = { at: now, bytes: 0 };
    return {
      path: "relay", relayProtocol: null, rttMs: this.rtt, fps: null, bitrate: Math.round((bytes * 8) / seconds),
      width: this.still?.width ?? null, height: this.still?.height ?? null,
      jitterBufferMs: null, decodeMs: null, packetsLost: null, freezes: null,
    };
  }

  private startPings() {
    this.unanswered = 0;
    if (this.pingTimer) return;
    this.ping();
    this.pingTimer = setInterval(() => this.ping(), DISPLAY_PING_INTERVAL_MS);
  }

  private stopPings() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private ping() {
    if (this.unanswered >= LOST_AFTER_PINGS) return this.close("lost");
    this.unanswered += 1;
    this.pingId += 1;
    this.pingedAt = performance.now();
    this.tell({ type: "ping", id: this.pingId });
  }

  close(reason = "closed") {
    if (this.currentState === "closed") return;
    this.reason = reason;
    this.currentState = "closed";
    this.abort.abort();
    this.stopPings();
    for (const timer of [this.readyTimer, this.upgradeTimer, this.moveTimer]) if (timer) clearTimeout(timer);
    this.video?.close(reason);
    this.video = null;
    this.socket.close();
    this.emit("state", "closed");
  }
}

class NoVideoError extends Error {}
