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

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const speak = () => processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(3200) } });

test("a new recording starts while the previous one finishes, on the same connection", async (t) => {
  installFakeAudio(t);
  const client = new VoiceInputClient({
    url: "wss://voice.test/asr/ws",
    getAccessToken: () => "token",
    WebSocketImpl: FakeSocket,
  });
  const sent = () => sockets[0]?.sent.map((message) => [message.type, message.requestId]) ?? [];
  const reply = (type: string, requestId: string | undefined, text?: string) =>
    sockets[0]?.reply({ type, requestId, payload: { text } });

  const finals: string[] = [];
  const first = client.start({ onFinal: (text) => finals.push(text) });
  await tick();
  const firstId = sockets[0]?.sent.at(-1)?.requestId;
  reply("asr.started", firstId);
  await first;
  speak();
  client.stop();

  let listening = false;
  const second = client.start({ onListening: () => { listening = true; } });
  await tick();
  assert.ok(listening);
  speak();
  client.stop();
  assert.equal(sent().filter(([type]) => type === "asr.start").length, 1);

  reply("asr.final", firstId, "one");
  reply("asr.done", firstId);
  await tick();
  const secondId = sockets[0]?.sent.at(-1)?.requestId;
  assert.notEqual(secondId, firstId);
  reply("asr.started", secondId);
  await second;

  assert.deepEqual(finals, ["one"]);
  assert.deepEqual(sent(), [
    ["auth", undefined],
    ["asr.start", firstId],
    ["asr.audio", firstId],
    ["asr.stop", firstId],
    ["asr.start", secondId],
    ["asr.audio", secondId],
    ["asr.stop", secondId],
  ]);
  assert.equal(sockets.length, 1);
  client.close();
});
