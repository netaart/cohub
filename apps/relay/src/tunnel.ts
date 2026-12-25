/**
 * One machine's tunnel: the machine's socket plus every peer request and bridged socket routed to it.
 * Adapted from alma-relay's TunnelDO (MIT, https://github.com/yetone/alma-relay): protocol-3 framing,
 * per-stream credit driven by the response stream's pull(), and hibernation between uses.
 */
import { DurableObject } from "cloudflare:workers";
import {
  decodeRelayBinaryFrame,
  encodeRelayBinaryFrame,
  parseRelayFrame,
  RELAY_BINARY,
  RELAY_BODY_WINDOW,
  RELAY_CLOSE,
  RELAY_PROTOCOL,
  RELAY_SLICE,
  RELAY_STREAM_WINDOW,
  type RelayFrame,
  type RelayHeaders,
  type RelayPin,
  type RelayScope,
  type RelayServing,
} from "@cohub/protocol/relay";
import { reportToApi } from "./callbacks.js";
import type { Env } from "./index.js";

export const TUNNEL_HEADERS = {
  role: "x-cohub-tunnel-role",
  machine: "x-cohub-machine",
  action: "x-cohub-action",
  space: "x-cohub-space",
  scope: "x-cohub-scope",
  pin: "x-cohub-pin",
  instance: "x-cohub-instance",
} as const;

const HEAD_TIMEOUT_MS = 120_000;
const OPEN_TIMEOUT_MS = 30_000;
const MAX_PENDING = 256;
const MAX_PEERS = 256;
/** Of each of the above, what ports may take, leaving the rest to Cohub's own requests and sessions. */
const MAX_PORT_STREAMS = 192;
const PRE_OPEN_MAX = 4 * 1024 * 1024;
const QUEUE_MARK = 256 * 1024;
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding"]);

type MachineAttachment = { role: "machine"; machineId: string; connectionId: string; instance?: string; replaced?: boolean };
type Attachment = MachineAttachment | { role: "peer"; id: string; opened: boolean };

type OpenResult = { protocol?: string; error?: undefined } | { status: number; error: string };

type HeadResult = { status: number; headers: RelayHeaders; error?: undefined } | { status: number; error: string };

type PendingRequest = {
  port: boolean;
  head: (result: HeadResult) => void;
  headSent: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  enqueue: (chunk: Uint8Array) => void;
  close: () => void;
  fail: (message: string) => void;
  bodyCredit: number;
  wakeBody: (() => void) | null;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

const offline = () => json(503, { error: "This machine is offline" });

function machineHeaders(request: Request): Record<string, string> {
  return Object.fromEntries([...request.headers].filter(([name]) => !name.startsWith("x-cohub-")));
}

function closeCode(code: number | undefined): number {
  if (code === undefined) return 1000;
  if ((code >= 1000 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999)) return code;
  return 1000;
}

function closeReason(reason: string | undefined): string {
  if (!reason) return "";
  let cut = reason;
  while (encoder.encode(cut).byteLength > 123) cut = cut.slice(0, -1);
  return cut;
}

export class MachineTunnel extends DurableObject<Env> {
  private pending = new Map<string, PendingRequest>();
  private queues = new Map<string, { frames: Uint8Array[]; bytes: number }>();
  /** Sockets to a port, whose upgrade waits for what the machine's server answers. */
  private opening = new Map<string, (result: OpenResult) => void>();
  private keepalive: ReturnType<typeof setInterval> | null = null;
  private counter = 0;
  /** Reports reach the API in the order they happened: connected, then what it serves, then disconnected. */
  private reports: Promise<unknown> = Promise.resolve();

  override async fetch(request: Request): Promise<Response> {
    const role = request.headers.get(TUNNEL_HEADERS.role);
    const machineId = request.headers.get(TUNNEL_HEADERS.machine) ?? "";
    if (role === "machine") return this.acceptMachine(machineId, request.headers.get(TUNNEL_HEADERS.instance) ?? undefined);
    if (role === "control") return this.control(request.headers.get(TUNNEL_HEADERS.action));
    const space = request.headers.get(TUNNEL_HEADERS.space) ?? "";
    const scope = JSON.parse(request.headers.get(TUNNEL_HEADERS.scope) ?? "[]") as RelayScope[];
    if (role === "session") return this.acceptPeer(space, scope);
    if (role === "socket") return this.openSocket(request, scope);
    const pin = request.headers.get(TUNNEL_HEADERS.pin);
    if (role === "http") return this.forwardHttp(request, space, scope, pin ? (JSON.parse(pin) as RelayPin) : undefined);
    return json(400, { error: "Unknown tunnel role" });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (attachment?.role === "machine") {
      if (!attachment.replaced) this.fromMachine(ws, attachment, message);
    } else if (attachment?.role === "peer") {
      this.fromPeer(ws, attachment, message);
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const attachment = ws.deserializeAttachment() as Attachment | null;
    if (attachment?.role === "machine" && !attachment.replaced) {
      attachment.replaced = true;
      ws.serializeAttachment(attachment);
      this.dropStreams("The machine disconnected");
      this.report(attachment, "disconnected", {});
    } else if (attachment?.role === "peer") {
      this.forgetQueue(attachment.id);
      const machine = this.machineSocket();
      if (machine) this.send(machine, { t: "wclose", id: attachment.id, code: closeCode(code), reason: closeReason(reason) });
    }
    try {
      ws.close(closeCode(code), closeReason(reason));
    } catch {
      // Already closed.
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011, "WebSocket error");
  }

  private machineSocket(): WebSocket | null {
    for (const ws of this.ctx.getWebSockets("machine")) {
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (attachment?.role === "machine" && !attachment.replaced && ws.readyState === WebSocket.OPEN) return ws;
    }
    return null;
  }

  private peerSocket(id: string): WebSocket | null {
    return this.ctx.getWebSockets(`p:${id}`)[0] ?? null;
  }

  private send(ws: WebSocket, frame: RelayFrame | Uint8Array): boolean {
    try {
      ws.send(frame instanceof Uint8Array ? frame : JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}${this.counter}-${crypto.randomUUID().slice(0, 8)}`;
  }

  private acceptMachine(machineId: string, instance?: string): Response {
    const previous = this.machineSocket();
    if (previous) {
      previous.serializeAttachment({ ...(previous.deserializeAttachment() as MachineAttachment), replaced: true } satisfies Attachment);
      this.dropStreams("The machine reconnected");
      try {
        previous.close(RELAY_CLOSE.replaced, "Replaced by a newer connection");
      } catch {
        // Already closed.
      }
    }
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, ["machine"]);
    const attachment: MachineAttachment = { role: "machine", machineId, connectionId: crypto.randomUUID(), ...(instance ? { instance } : {}) };
    server.serializeAttachment(attachment);
    this.send(server, { t: "registered", proto: RELAY_PROTOCOL, window: RELAY_STREAM_WINDOW });
    this.report(attachment, "connected", { instance: attachment.instance }, (status) => {
      // 404: the machine was removed, so its connection ends here. 403: Cohub refused it (as for a deactivated owner); sandboxd decides what that means.
      if (status === 404) this.evict();
      else if (status === 403) this.closeMachine(1012, "Cohub refused this machine for now");
      // Unreachable after retries: an unregistered connection would be ignored by later reports, so drop it and let the machine dial again.
      else if (status === 0 || status >= 500) this.closeConnection(attachment.connectionId, 1012, "Cohub could not register this machine");
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  private report(attachment: MachineAttachment, event: "connected" | "serving" | "events" | "disconnected", body: Record<string, unknown>, then?: (status: number) => void) {
    const sent = this.reports.then(async () => {
      const status = await reportToApi(this.env, attachment.machineId, event, { connectionId: attachment.connectionId, ...body });
      then?.(status);
    });
    this.reports = sent.catch(() => undefined);
    this.ctx.waitUntil(this.reports);
  }

  private control(action: string | null): Response {
    if (action === "evict") {
      this.evict();
      return json(200, { ok: true });
    }
    if (action === "reconnect") {
      this.closeMachine(1012, "Cohub asked this machine to reconnect");
      return json(200, { ok: true });
    }
    if (action === "sync" || action === "runs") {
      const machine = this.machineSocket();
      return json(200, { ok: true, online: machine ? this.send(machine, { t: action }) : false });
    }
    return json(400, { error: "Unknown action" });
  }

  private evict() {
    this.closeMachine(RELAY_CLOSE.revoked, "This machine was removed from Cohub");
  }

  private closeMachine(code: number, reason: string) {
    const machine = this.machineSocket();
    if (!machine) return;
    const attachment = machine.deserializeAttachment() as MachineAttachment;
    machine.serializeAttachment({ ...attachment, replaced: true } satisfies Attachment);
    this.dropStreams(reason);
    if (code !== RELAY_CLOSE.revoked) this.report(attachment, "disconnected", {});
    try {
      machine.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  /** Closes one machine connection without reporting it, for a connection the API never registered. */
  private closeConnection(connectionId: string, code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets("machine")) {
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (attachment?.role !== "machine" || attachment.connectionId !== connectionId || attachment.replaced) continue;
      ws.serializeAttachment({ ...attachment, replaced: true } satisfies Attachment);
      this.dropStreams(reason);
      try {
        ws.close(code, reason);
      } catch {
        // Already closed.
      }
      return;
    }
  }

  private acceptPeer(space: string, scope: RelayScope[]): Response {
    const machine = this.machineSocket();
    if (!machine) return offline();
    if (this.ctx.getWebSockets("peer").length >= MAX_PEERS) return json(503, { error: "Too many sessions on this machine" });
    const id = this.nextId("w");
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, ["peer", `p:${id}`]);
    server.serializeAttachment({ role: "peer", id, opened: false } satisfies Attachment);
    this.queues.set(id, { frames: [], bytes: 0 });
    this.syncKeepalive();
    this.send(machine, { t: "wopen", id, space, scope, path: "/session" });
    return new Response(null, { status: 101, webSocket: client });
  }

  private async openSocket(request: Request, scope: RelayScope[]): Promise<Response> {
    const machine = this.machineSocket();
    if (!machine) return offline();
    if (this.ctx.getWebSockets("peer").length >= MAX_PEERS || this.ctx.getWebSockets("port").length >= MAX_PORT_STREAMS) return json(503, { error: "Too many sessions on this machine" });
    const id = this.nextId("w");
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, ["peer", "port", `p:${id}`]);
    server.serializeAttachment({ role: "peer", id, opened: false } satisfies Attachment);
    const url = new URL(request.url);
    const opened = await new Promise<OpenResult>((resolve) => {
      const timer = setTimeout(() => resolve({ status: 504, error: "The machine did not respond in time" }), OPEN_TIMEOUT_MS);
      this.opening.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      request.signal.addEventListener("abort", () => resolve({ status: 499, error: "The peer went away" }));
      if (!this.send(machine, { t: "wopen", id, space: "", scope, path: `${url.pathname}${url.search}`, headers: machineHeaders(request) })) {
        resolve({ status: 503, error: "This machine is offline" });
      }
    });
    this.opening.delete(id);
    if (opened.error !== undefined) {
      this.send(machine, { t: "wclose", id, code: 1001 });
      server.close(1011, closeReason(opened.error));
      return json(opened.status, { error: opened.error });
    }
    return new Response(null, { status: 101, webSocket: client, headers: opened.protocol ? { "sec-websocket-protocol": opened.protocol } : {} });
  }

  /** Holds the object awake while a peer's messages wait for `wopened`: they live only in memory. */
  private syncKeepalive() {
    if (this.queues.size > 0 && !this.keepalive) {
      this.keepalive = setInterval(() => this.syncKeepalive(), 30_000);
    } else if (this.queues.size === 0 && this.keepalive) {
      clearInterval(this.keepalive);
      this.keepalive = null;
    }
  }

  private forgetQueue(id: string) {
    if (this.queues.delete(id)) this.syncKeepalive();
  }

  private fromPeer(ws: WebSocket, attachment: Extract<Attachment, { role: "peer" }>, message: string | ArrayBuffer) {
    const kind = typeof message === "string" ? RELAY_BINARY.socketText : RELAY_BINARY.socketBinary;
    const payload = typeof message === "string" ? encoder.encode(message) : new Uint8Array(message);
    const frame = encodeRelayBinaryFrame(kind, attachment.id, payload);
    if (!attachment.opened) {
      const queue = this.queues.get(attachment.id);
      if (!queue || queue.bytes + payload.byteLength > PRE_OPEN_MAX) {
        ws.close(1009, "Too much sent before the session opened");
        return;
      }
      queue.frames.push(frame);
      queue.bytes += payload.byteLength;
      return;
    }
    const machine = this.machineSocket();
    if (!machine || !this.send(machine, frame)) ws.close(1012, "The machine went offline");
  }

  private fromMachine(machine: WebSocket, attachment: MachineAttachment, message: string | ArrayBuffer) {
    if (typeof message !== "string") {
      this.chunkFromMachine(machine, new Uint8Array(message));
      return;
    }
    const frame = parseRelayFrame(message);
    if (!frame) return;
    switch (frame.t) {
      case "serving":
        if (Array.isArray(frame.spaces)) this.report(attachment, "serving", { spaces: frame.spaces satisfies RelayServing });
        return;
      case "events":
        if (Array.isArray(frame.events) && frame.events.length) this.report(attachment, "events", { events: frame.events });
        return;
      case "hres": {
        const entry = this.pending.get(frame.id);
        if (!entry || entry.headSent) return;
        entry.headSent = true;
        if (entry.timer) clearTimeout(entry.timer);
        entry.head({ status: frame.status, headers: frame.headers });
        return;
      }
      case "hend": {
        const entry = this.pending.get(frame.id);
        if (!entry) return;
        this.pending.delete(frame.id);
        entry.close();
        return;
      }
      case "herr": {
        const entry = this.pending.get(frame.id);
        if (!entry) return;
        this.pending.delete(frame.id);
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.headSent) entry.fail(frame.message);
        else entry.head({ status: 502, error: frame.message || "The machine failed the request" });
        return;
      }
      case "hack": {
        const entry = this.pending.get(frame.id);
        if (!entry) return;
        entry.bodyCredit += frame.n;
        entry.wakeBody?.();
        return;
      }
      case "wopened": {
        const peer = this.peerSocket(frame.id);
        if (!peer) {
          this.send(machine, { t: "wclose", id: frame.id, code: 1001, reason: "The peer went away" });
          return;
        }
        peer.serializeAttachment({ role: "peer", id: frame.id, opened: true } satisfies Attachment);
        for (const queued of this.queues.get(frame.id)?.frames ?? []) this.send(machine, queued);
        this.forgetQueue(frame.id);
        this.opening.get(frame.id)?.({ protocol: frame.protocol });
        return;
      }
      case "werr":
        this.opening.get(frame.id)?.({ status: 502, error: frame.message });
        this.forgetQueue(frame.id);
        this.peerSocket(frame.id)?.close(1011, closeReason(frame.message));
        return;
      case "wclose":
        this.forgetQueue(frame.id);
        this.peerSocket(frame.id)?.close(closeCode(frame.code), closeReason(frame.reason));
        return;
    }
  }

  private chunkFromMachine(machine: WebSocket, data: Uint8Array) {
    const frame = decodeRelayBinaryFrame(data);
    if (!frame) return;
    if (frame.kind === RELAY_BINARY.responseChunk) {
      this.pending.get(frame.id)?.enqueue(frame.payload.slice());
      return;
    }
    if (frame.kind !== RELAY_BINARY.socketText && frame.kind !== RELAY_BINARY.socketBinary) return;
    const peer = this.peerSocket(frame.id);
    if (!peer) return;
    try {
      peer.send(frame.kind === RELAY_BINARY.socketText ? decoder.decode(frame.payload) : frame.payload.slice());
    } catch {
      return;
    }
    // Workers report no WebSocket backpressure: a message handed to the peer socket is acknowledged at once.
    this.send(machine, { t: "ack", id: frame.id, n: frame.payload.byteLength });
  }

  private dropStreams(reason: string) {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.headSent) entry.fail(reason);
      else entry.head({ status: 502, error: reason });
      entry.wakeBody?.();
    }
    this.pending.clear();
    for (const open of this.opening.values()) open({ status: 503, error: reason });
    for (const peer of this.ctx.getWebSockets("peer")) {
      try {
        peer.close(1012, reason);
      } catch {
        // Already closed.
      }
    }
    this.queues.clear();
    this.syncKeepalive();
  }

  private async forwardHttp(request: Request, space: string, scope: RelayScope[], pin: RelayPin | undefined): Promise<Response> {
    const machine = this.machineSocket();
    if (!machine) return offline();
    const port = scope.includes("ports:public");
    if (this.pending.size >= MAX_PENDING || port && [...this.pending.values()].filter((entry) => entry.port).length >= MAX_PORT_STREAMS) return json(503, { error: "Too many requests to this machine" });

    const url = new URL(request.url);
    const id = this.nextId("h");
    const headers = machineHeaders(request);
    const streaming = request.body !== null;
    let resolveHead: (result: HeadResult) => void = () => {};
    const head = new Promise<HeadResult>((resolve) => {
      resolveHead = resolve;
    });
    const entry: PendingRequest = {
      port,
      head: (result) => resolveHead(result),
      headSent: false,
      timer: null,
      enqueue: () => {},
      close: () => {},
      fail: () => {},
      bodyCredit: RELAY_BODY_WINDOW,
      wakeBody: null,
    };
    this.pending.set(id, entry);
    const live = () => this.pending.get(id) === entry;
    const cancel = () => {
      if (!live()) return;
      this.pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      const current = this.machineSocket();
      if (current) this.send(current, { t: "hcancel", id });
      entry.close();
      entry.wakeBody?.();
    };
    const armHeadTimer = () => {
      entry.timer = setTimeout(() => {
        if (!live() || entry.headSent) return;
        cancel();
        resolveHead({ status: 504, error: "The machine did not respond in time" });
      }, HEAD_TIMEOUT_MS);
    };

    let enqueued = 0;
    let acked = 0;
    const self = this;
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          entry.enqueue = (chunk) => {
            try {
              controller.enqueue(chunk);
              enqueued += chunk.byteLength;
            } catch {
              // The peer went away.
            }
          };
          entry.close = () => {
            try {
              controller.close();
            } catch {
              // Already closed.
            }
          };
          entry.fail = (message) => {
            try {
              controller.error(new Error(message));
            } catch {
              // Already closed.
            }
          };
        },
        // Bytes the peer has taken out of this queue are acknowledged, so the machine keeps at most
        // its window here for a slow reader, and only on this stream.
        pull(controller) {
          const delivered = enqueued - Math.max(0, QUEUE_MARK - (controller.desiredSize ?? QUEUE_MARK));
          if (delivered <= acked || !live()) return;
          const current = self.machineSocket();
          if (current) self.send(current, { t: "ack", id, n: delivered - acked });
          acked = delivered;
        },
        cancel() {
          cancel();
        },
      },
      { highWaterMark: QUEUE_MARK, size: (chunk) => chunk.byteLength },
    );
    request.signal.addEventListener("abort", cancel);

    const path = `${url.pathname}${url.search}`;
    const frame: RelayFrame = { t: "hreq", id, space, scope, method: request.method, path, headers, ...(streaming ? { stream: true as const } : {}), ...(pin ? { pin } : {}) };
    if (!this.send(machine, frame)) {
      this.pending.delete(id);
      return offline();
    }
    if (streaming && request.body) void this.pumpBody(machine, id, entry, request.body, armHeadTimer);
    else armHeadTimer();

    const result = await head;
    if (result.error !== undefined) {
      this.pending.delete(id);
      return json(result.status, { error: result.error });
    }
    const responseHeaders = new Headers();
    for (const [name, value] of Object.entries(result.headers)) {
      if (HOP_BY_HOP.has(name.toLowerCase())) continue;
      for (const item of Array.isArray(value) ? value : [value]) responseHeaders.append(name, item);
    }
    const empty = result.status === 204 || result.status === 304 || request.method === "HEAD";
    const length = responseHeaders.get("content-length");
    try {
      // With its length kept, a body cut short does not pass for a whole one.
      const sized = empty || length === null ? body : body.pipeThrough(new FixedLengthStream(Number(length)));
      // A body the machine sent encoded passes as it is, not encoded once more.
      return new Response(empty ? null : sized, { status: result.status, headers: responseHeaders, encodeBody: responseHeaders.has("content-encoding") ? "manual" : "automatic" });
    } catch {
      cancel();
      return json(502, { error: "The machine answered with a status this relay cannot represent" });
    }
  }

  /** Streams a request body to the machine, never more than its body window ahead of its `hack`s. */
  private async pumpBody(machine: WebSocket, id: string, entry: PendingRequest, body: ReadableStream<Uint8Array>, armHeadTimer: () => void) {
    const live = () => this.pending.get(id) === entry;
    const reader = body.getReader();
    let parts: Uint8Array[] = [];
    let size = 0;
    const flush = async () => {
      if (size === 0) return true;
      const payload = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        payload.set(part, offset);
        offset += part.byteLength;
      }
      parts = [];
      size = 0;
      while (entry.bodyCredit <= 0) {
        if (!live()) return false;
        await new Promise<void>((resolve) => {
          entry.wakeBody = resolve;
        });
        entry.wakeBody = null;
      }
      if (!live()) return false;
      entry.bodyCredit -= payload.byteLength;
      return this.send(machine, encodeRelayBinaryFrame(RELAY_BINARY.requestBody, id, payload));
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (!live()) {
          await reader.cancel();
          return;
        }
        if (done) break;
        let offset = 0;
        while (offset < value.byteLength) {
          const take = Math.min(RELAY_SLICE - size, value.byteLength - offset);
          parts.push(value.subarray(offset, offset + take));
          size += take;
          offset += take;
          if (size >= RELAY_SLICE && !(await flush())) return;
        }
      }
      if (!(await flush())) return;
      this.send(machine, { t: "hreqend", id });
      armHeadTimer();
    } catch {
      if (!live()) return;
      this.pending.delete(id);
      this.send(machine, { t: "hcancel", id });
      entry.head({ status: 400, error: "The upload was interrupted" });
    }
  }
}
