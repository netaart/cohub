import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { VoiceInputClient, type WebSocketLike } from "../src/voice-input.js";

type Sent = { type: string; requestId?: string };

const sockets: FakeSocket[] = [];
let processor: { onaudioprocess: ((event: unknown) => void) | null } | null = null;

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: Sent[] = [];
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onerror: WebSocketLike["onerror"] = null;
  onclose: WebSocketLike["onclose"] = null;

  constructor() {
    sockets.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.({} as Event);
    });
  }

  send(data: string) {
    const message = JSON.parse(data) as Sent;
    this.sent.push(message);
    if (message.type === "auth") this.reply({ type: "system.auth.ok" });
  }

  reply(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }

  close() {
    this.readyState = 3;
  }
}

class FakeAudioContext {
  sampleRate = 16_000;
  async resume() {}
  async close() {}
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
  createScriptProcessor() {
    processor = { onaudioprocess: null, connect() {}, disconnect() {} } as typeof processor;
    return processor;
  }
}

const installFakeAudio = (t: TestContext) => {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
      permissions: { query: async () => ({ state: "granted" }) },
    },
  });
  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  t.after(() => {
    if (navigator) Object.defineProperty(globalThis, "navigator", navigator);
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
  });
};

const nextStart = async (socket: () => FakeSocket | undefined, count: number) => {
  for (let i = 0; i < 50; i += 1) {
    const starts = socket()?.sent.filter((message) => message.type === "asr.start") ?? [];
    if (starts.length > count) return starts.at(-1)?.requestId;
    await new Promise((resolve) => setTimeout(resolve));
  }
  throw new Error("asr.start was not sent");
};

test("sessions reuse one connection and keep audio spoken before the service is ready", async (t) => {
  installFakeAudio(t);
  const client = new VoiceInputClient({
    url: "wss://voice.test/asr/ws",
    getAccessToken: () => "token",
    WebSocketImpl: FakeSocket,
  });

  for (let i = 0; i < 2; i += 1) {
    const started = client.start();
    const requestId = await nextStart(() => sockets[0], i);
    const socket = sockets[0] as FakeSocket;
    const before = socket.sent.length;

    processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(3200) } });
    client.stop();
    assert.equal(socket.sent.length, before);

    socket.reply({ type: "asr.started", requestId });
    await started;
    assert.deepEqual(
      socket.sent.slice(before).map((message) => [message.type, message.requestId]),
      [["asr.audio", requestId], ["asr.stop", requestId]],
    );
    socket.reply({ type: "asr.done", requestId });
  }

  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]?.sent.filter((message) => message.type === "auth").length, 1);
  client.close();
});
