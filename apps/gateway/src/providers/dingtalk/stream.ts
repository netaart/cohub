import WebSocket from "ws";
import type { DingTalkApi } from "./api.js";

export const ROBOT_TOPIC = "/v1.0/im/bot/messages/get";
const HEARTBEAT_MS = 8_000;
const RECONNECT_MAX_MS = 60_000;

type StreamFrame = {
  specVersion?: string;
  type: "SYSTEM" | "EVENT" | "CALLBACK" | string;
  headers: { messageId: string; topic: string; [key: string]: string | undefined };
  data: string;
};

function replyTo(frame: StreamFrame) {
  if (frame.type === "SYSTEM") {
    return frame.headers.topic === "ping" || frame.headers.topic === "disconnect"
      ? { code: 200, headers: frame.headers, message: "OK", data: frame.data }
      : null;
  }
  const data = frame.type === "EVENT" ? { status: "SUCCESS" } : { response: null };
  return { code: 200, headers: { contentType: "application/json", messageId: frame.headers.messageId }, message: "OK", data: JSON.stringify(data) };
}

type StreamOptions = {
  api: DingTalkApi;
  onCallback: (topic: string, data: unknown) => Promise<void>;
  onReady: () => void;
  onError: (error: unknown, attempts: number) => void;
};

export class DingTalkStream {
  private socket: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private readonly controller = new AbortController();
  private attempts = 0;

  constructor(private readonly options: StreamOptions) {}

  start() {
    void this.connect();
  }

  stop() {
    this.controller.abort();
    this.clear();
  }

  private clear() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.removeAllListeners();
    socket.on("error", () => undefined);
    socket.terminate();
  }

  private async connect() {
    const { signal } = this.controller;
    if (signal.aborted) return;
    try {
      const { endpoint, ticket } = await this.options.api.openStream([ROBOT_TOPIC], AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      if (signal.aborted) return;
      if (!endpoint?.startsWith("wss://") || !ticket) throw new Error("Missing DingTalk Stream endpoint");
      const socket = new WebSocket(`${endpoint}?ticket=${encodeURIComponent(ticket)}`);
      this.socket = socket;
      let alive = true;
      socket.on("open", () => {
        this.attempts = 0;
        this.options.onReady();
        this.heartbeat = setInterval(() => {
          if (!alive) return socket.terminate();
          alive = false;
          socket.ping();
        }, HEARTBEAT_MS);
      });
      socket.on("pong", () => { alive = true; });
      socket.on("message", (raw) => { alive = true; void this.receive(socket, raw.toString()).catch(() => this.options.onError(new Error("DingTalk callback failed; waiting for redelivery"), 2)); });
      socket.on("close", () => this.retry(socket, new Error("DingTalk closed the Stream connection")));
      socket.on("error", (error) => this.retry(socket, error));
    } catch (error) {
      this.retry(null, error);
    }
  }

  private retry(socket: WebSocket | null, error: unknown) {
    if (this.controller.signal.aborted || socket !== this.socket) return;
    this.clear();
    this.attempts += 1;
    this.options.onError(error, this.attempts);
    const delay = Math.min(RECONNECT_MAX_MS, 1000 * 2 ** this.attempts) + Math.random() * 1000;
    setTimeout(() => void this.connect(), delay).unref();
  }

  private async receive(socket: WebSocket, raw: string) {
    let frame: StreamFrame;
    try {
      frame = JSON.parse(raw) as StreamFrame;
    } catch {
      return;
    }
    if (frame.type === "CALLBACK") await this.options.onCallback(frame.headers.topic, JSON.parse(frame.data));
    const reply = replyTo(frame);
    if (reply && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply));
    if (frame.type === "SYSTEM" && frame.headers.topic === "disconnect") return socket.close();
  }
}
