import * as z from "zod";
import { defineAction, type ConnectorActionDefinition } from "../connector.js";
import { feishuData, feishuFile } from "./api.js";
import { invalid, linkOf } from "./refs.js";

type Minute = { token: string; title?: string; owner_id?: string; create_time?: string; duration?: string; url?: string };

const MAX_TRANSCRIPT_CHARS = 40_000;

function minuteToken(ref: string): string {
  const value = ref.trim();
  const url = linkOf(value);
  if (!url) return value;
  const [kind, token] = url.pathname.split("/").filter(Boolean);
  if (kind !== "minutes" || !token) throw invalid(`${value} is not a Minutes link (/minutes/…)`);
  return token;
}

async function readCapped(body: ReadableStream<Uint8Array>, offset: number): Promise<{ text: string; truncated: boolean }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let seen = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      const decoded = decoder.decode(chunk.value, { stream: true });
      text += decoded.slice(Math.max(0, offset - seen));
      seen += decoded.length;
      if (text.length > MAX_TRANSCRIPT_CHARS) {
        const line = text.lastIndexOf("\n", MAX_TRANSCRIPT_CHARS);
        return { text: text.slice(0, line > MAX_TRANSCRIPT_CHARS / 2 ? line + 1 : MAX_TRANSCRIPT_CHARS), truncated: true };
      }
    }
    return { text: text + decoder.decode().slice(Math.max(0, offset - seen)), truncated: false };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const minuteRef = z.string().min(1).describe("A Minutes link (/minutes/…) or minute token");

export const minutesActions: Record<string, ConnectorActionDefinition> = {
  get_minute: defineAction({
    description: "A Feishu Minutes recording's title, owner, creation time, duration and link.",
    effect: "read",
    scopes: ["minutes:minutes.basic:read"],
    input: z.object({ minute: minuteRef }),
    async run(context, input) {
      const token = minuteToken(input.minute);
      const data = await feishuData(context, `/minutes/v1/minutes/${encodeURIComponent(token)}`, { query: { user_id_type: "open_id" } });
      const minute = data.minute as Minute | undefined;
      if (!minute) throw invalid(`The recording ${token} was not found`);
      return {
        token: minute.token,
        title: minute.title ?? null,
        ownerId: minute.owner_id ?? null,
        createdAt: minute.create_time ? new Date(Number(minute.create_time)).toISOString() : null,
        durationSeconds: minute.duration ? Math.round(Number(minute.duration) / 1000) : null,
        url: minute.url ?? null,
      };
    },
  }),
  get_minute_transcript: defineAction({
    description: `A Feishu Minutes recording's transcript as text, with speakers and timestamps. At most ${MAX_TRANSCRIPT_CHARS} characters a call: when \`truncated\`, read on from \`nextOffset\`.`,
    effect: "read",
    scopes: ["minutes:minutes.transcript:export"],
    input: z.object({ minute: minuteRef, offset: z.number().int().min(0).default(0).describe("Characters to skip") }),
    async run(context, input) {
      const token = minuteToken(input.minute);
      const response = await feishuFile(context, `/minutes/v1/minutes/${encodeURIComponent(token)}/transcript`, { need_speaker: "true", need_timestamp: "true", file_format: "txt" });
      if (!response.body) return { token, transcript: "", truncated: false, nextOffset: null };
      const { text, truncated } = await readCapped(response.body, input.offset);
      return { token, transcript: text, truncated, nextOffset: truncated ? input.offset + text.length : null };
    },
  }),
};
