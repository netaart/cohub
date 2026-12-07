import assert from "node:assert/strict";
import test from "node:test";
import { AppRoomRtc } from "../src/apis/app-room-rtc.js";
import type { HttpTransport } from "../src/transport.js";

test("a throwing PeerConnection factory releases the hosted session", async () => {
  const methods: string[] = [];
  const rtc = new AppRoomRtc({
    roomId: "room", appId: "app", ticket: "ticket", hosted: true,
    participantId: () => "participant", members: () => [], onMembersChanged: () => () => {},
    createPeerConnection() { throw new Error("Adapter failed"); },
    transport: { async request(_path: string, options: { method: string }) {
      methods.push(options.method);
      return options.method === "POST" ? { sessionId: "session", iceServers: [] } : {};
    } } as unknown as HttpTransport,
  });
  await assert.rejects(rtc.start(), /Adapter failed/);
  await rtc.shutdown();
  assert.deepEqual(methods, ["POST", "DELETE"]);
  assert.equal(rtc.state, "closed");
});
