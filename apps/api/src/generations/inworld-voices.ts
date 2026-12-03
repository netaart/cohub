import {
  INWORLD_VOICE_MODEL,
  type DeletedVoice,
  type DesignedVoice,
  type DesignVoiceRequest,
  type PublishedVoice,
} from "@cohub/protocol/generation";
import * as z from "zod";
import { createVoiceReceipts, voiceIdSchema } from "./voice-receipts.js";

const voiceSchema = z.object({
  object: z.literal("audio.voice"),
  provider: z.literal("inworld"),
  id: voiceIdSchema,
  status: z.enum(["active", "draft"]),
});
const draftListSchema = z.object({ object: z.literal("list"), data: z.tuple([voiceSchema]) });
const deletedSchema = z.object({
  object: z.literal("audio.voice.deleted"),
  id: voiceIdSchema,
  deleted: z.literal(true),
  upstream_retained: z.literal(false).optional(),
});
const relayErrorSchema = z.object({ error: z.object({ code: z.string() }) });

type ReceiptScope = { spaceId: string; actorId: string };

export class VoiceManagementError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 429 | 502 | 503, readonly code: string, message: string) {
    super(message);
  }
}

const invalidResponse = () => new VoiceManagementError(502, "voice_relay_invalid_response", "The voice relay returned an unexpected response.");

export function createInworldVoiceService(env: NodeJS.ProcessEnv) {
  const baseUrl = env.INWORLD_VOICE_RELAY_BASE_URL?.trim();
  const token = env.INWORLD_VOICE_RELAY_TOKEN?.trim();
  const receiptKey = env.INWORLD_VOICE_RECEIPT_KEY?.trim();
  if (!baseUrl || !token || !receiptKey || receiptKey.length < 32) return null;
  const base = URL.parse(baseUrl);
  if (base?.protocol !== "https:" || base.username || base.password || base.href !== `${base.origin}/`) return null;

  const voicesUrl = new URL("/v1/audio/voices", base);
  const receipts = createVoiceReceipts(receiptKey, voicesUrl.href);
  const designEnabled = env.INWORLD_VOICE_ALLOW_UNBILLED_DESIGN === "true";

  async function request(method: "POST" | "DELETE", url: URL, body?: object): Promise<unknown> {
    const response = await fetch(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(125_000),
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => {
      throw new VoiceManagementError(502, "voice_relay_unavailable", "The voice relay request did not complete.");
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return data;

    // Only surface known error classes; relay messages can include private IDs and URLs.
    const parsed = relayErrorSchema.safeParse(data);
    const code = parsed.data?.error.code;
    if (response.status === 404 && code === "voice_not_found") {
      throw new VoiceManagementError(404, code, "The voice was not found.");
    }
    if (response.status === 400 && code === "invalid_request") {
      throw new VoiceManagementError(400, code, "The voice relay rejected the input.");
    }
    if (response.status === 400 && code === "voice_capacity_exhausted") {
      throw new VoiceManagementError(409, code, "The voice relay has no free voice slots.");
    }
    if (response.status === 429) {
      throw new VoiceManagementError(429, "voice_rate_limited", "The voice relay rate limit was reached.");
    }
    throw new VoiceManagementError(502, "voice_relay_error", "The voice relay rejected the request or is unavailable.");
  }

  function mutationTarget(scope: ReceiptScope, receipt: string, operation: "publish" | "delete") {
    const id = receipts.verify(scope, receipt);
    if (!id) throw new VoiceManagementError(403, "invalid_voice_receipt", "A valid voice receipt for this account and Space is required.");
    const url = new URL(`${voicesUrl.href}/${encodeURIComponent(id)}${operation === "publish" ? "/publish" : ""}`);
    url.searchParams.set("model", INWORLD_VOICE_MODEL);
    return { id, url };
  }

  return {
    async design(scope: ReceiptScope, input: Omit<DesignVoiceRequest, "spaceId">): Promise<DesignedVoice> {
      if (!designEnabled) throw new VoiceManagementError(503, "voice_design_disabled", "Voice design is disabled.");
      const data = await request("POST", voicesUrl, {
        model: INWORLD_VOICE_MODEL,
        type: "design",
        prompt: input.prompt,
        preview_text: input.previewText,
        language: input.language,
        candidates: 1,
      });
      const parsed = draftListSchema.safeParse(data);
      if (!parsed.success || parsed.data.data[0].status !== "draft") throw invalidResponse();
      const voiceId = parsed.data.data[0].id;
      return { model: INWORLD_VOICE_MODEL, voiceId, ...receipts.issue(scope, voiceId) };
    },
    async publish(scope: ReceiptScope, receipt: string): Promise<PublishedVoice> {
      const { id, url } = mutationTarget(scope, receipt, "publish");
      const parsed = voiceSchema.safeParse(await request("POST", url, {}));
      if (!parsed.success || parsed.data.id !== id || parsed.data.status !== "active") throw invalidResponse();
      return { voiceId: id };
    },
    async delete(scope: ReceiptScope, receipt: string): Promise<DeletedVoice> {
      const { id, url } = mutationTarget(scope, receipt, "delete");
      try {
        const parsed = deletedSchema.safeParse(await request("DELETE", url));
        if (!parsed.success || parsed.data.id !== id) throw invalidResponse();
        return { deleted: true, alreadyAbsent: false };
      } catch (error) {
        if (error instanceof VoiceManagementError && error.code === "voice_not_found") {
          return { deleted: true, alreadyAbsent: true };
        }
        throw error;
      }
    },
  };
}
