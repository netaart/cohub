import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { decodeRelayBinaryFrame, encodeRelayBinaryFrame, parseRelayFrame, type RelayBinaryKind } from "./src/relay/index.js";

type Fixture = {
  binary: { name: string; kind: RelayBinaryKind; id: string; payloadHex: string; frameHex: string }[];
  invalidBinary: { name: string; frameHex: string }[];
  text: Record<string, unknown>[];
};

const fixture = JSON.parse(readFileSync(new URL("./fixtures/relay.json", import.meta.url), "utf8")) as Fixture;
const hex = (value: string) => Uint8Array.from(Buffer.from(value, "hex"));

describe("relay frames", () => {
  for (const item of fixture.binary) {
    it(`encodes and decodes ${item.name}`, () => {
      const frame = encodeRelayBinaryFrame(item.kind, item.id, hex(item.payloadHex));
      assert.equal(Buffer.from(frame).toString("hex"), item.frameHex);
      const decoded = decodeRelayBinaryFrame(hex(item.frameHex));
      assert.ok(decoded);
      assert.equal(decoded.kind, item.kind);
      assert.equal(decoded.id, item.id);
      assert.equal(Buffer.from(decoded.payload).toString("hex"), item.payloadHex);
    });
  }

  for (const item of fixture.invalidBinary) {
    it(`rejects ${item.name}`, () => {
      assert.equal(decodeRelayBinaryFrame(hex(item.frameHex)), null);
    });
  }

  it("rejects stream ids it cannot frame", () => {
    assert.throws(() => encodeRelayBinaryFrame(1, "", new Uint8Array()));
    assert.throws(() => encodeRelayBinaryFrame(1, "x".repeat(256), new Uint8Array()));
  });

  it("parses every text frame", () => {
    for (const frame of fixture.text) assert.deepEqual(parseRelayFrame(JSON.stringify(frame)), frame);
    assert.equal(parseRelayFrame("not json"), null);
    assert.equal(parseRelayFrame(JSON.stringify({ id: "h1" })), null);
  });
});
