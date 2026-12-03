function lengthDelimited(bytes: Uint8Array, field: number): Uint8Array | undefined {
  let offset = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = bytes[offset++];
      if (byte === undefined) return undefined;
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    return undefined;
  };
  while (offset < bytes.length) {
    const key = varint();
    if (key === undefined) return undefined;
    const wire = key % 8;
    if (wire === 0) { if (varint() === undefined) return undefined; continue; }
    if (wire === 1 || wire === 5) { offset += wire === 1 ? 8 : 4; continue; }
    if (wire !== 2) return undefined;
    const length = varint();
    if (length === undefined || offset + length > bytes.length) return undefined;
    if (Math.floor(key / 8) === field) return bytes.subarray(offset, offset + length);
    offset += length;
  }
  return undefined;
}

/** Anthropic tags a thinking block that summarizes the model's words to the user as `narration` in its signature. */
export function signsNarration(signature: string): boolean {
  const envelope = Buffer.from(signature, "base64");
  const header = lengthDelimited(envelope, 2);
  const block = header && lengthDelimited(header, 1);
  const kind = block && lengthDelimited(block, 8);
  return kind !== undefined && Buffer.from(kind).toString() === "narration";
}
