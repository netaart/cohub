import type { DeletedVoice, DesignedVoice, DesignVoiceRequest, PublishedVoice } from "@cohub/protocol/generation";
import * as z from "zod";
import { config } from "../config.js";

const voiceModel = "inworld-tts-2-flash";
const voiceIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,255}$/);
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

export class VoiceManagementError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 429 | 502 | 503, readonly code: string, message: string) {
    super(message);
  }
}

const invalidResponse = () => new VoiceManagementError(502, "voice_relay_invalid_response", "The voice relay returned an unexpected response.");

export function createInworldVoiceService(env: NodeJS.ProcessEnv) {
  const baseUrl = env.INWORLD_VOICE_RELAY_BASE_URL?.trim();
  const token = env.INWORLD_VOICE_RELAY_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  const base = URL.parse(baseUrl);
  if (base?.protocol !== "https:" || base.username || base.password || base.href !== `${base.origin}/`) return null;

  const voicesUrl = new URL("/v1/audio/voices", base);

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
      throw new VoiceManagementError(404, code, "The voice relay did not find the voice.");
    }
    if (response.status === 403 && code === "voice_management_forbidden") {
      throw new VoiceManagementError(502, "voice_relay_management_forbidden", "The configured voice relay account is not allowed to manage voices.");
    }
    if (response.status === 403 && code === "voice_model_not_allowed") {
      throw new VoiceManagementError(502, "voice_relay_model_not_allowed", "The configured voice relay token is not allowed to use the voice model.");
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

  function mutationUrl(voiceId: string, operation: "publish" | "delete") {
    if (!voiceIdSchema.safeParse(voiceId).success) {
      throw new VoiceManagementError(400, "invalid_voice_id", "Expected one voice ID, not a URL or path.");
    }
    const url = new URL(`${voicesUrl.href}/${voiceId}${operation === "publish" ? "/publish" : ""}`);
    url.searchParams.set("model", voiceModel);
    return url;
  }

  return {
    async design(input: DesignVoiceRequest): Promise<DesignedVoice> {
      const data = await request("POST", voicesUrl, {
        model: voiceModel,
        type: "design",
        prompt: input.prompt,
        preview_text: input.previewText,
        language: input.language,
        candidates: 1,
      });
      const parsed = draftListSchema.safeParse(data);
      if (!parsed.success || parsed.data.data[0].status !== "draft") throw invalidResponse();
      return { model: voiceModel, voiceId: parsed.data.data[0].id };
    },
    async publish(voiceId: string): Promise<PublishedVoice> {
      const parsed = voiceSchema.safeParse(await request("POST", mutationUrl(voiceId, "publish"), {
        tags: [`cohub-${config.env}`],
      }));
      if (!parsed.success || parsed.data.id !== voiceId || parsed.data.status !== "active") throw invalidResponse();
      return { voiceId };
    },
    async delete(voiceId: string): Promise<DeletedVoice> {
      const url = mutationUrl(voiceId, "delete");
      try {
        const parsed = deletedSchema.safeParse(await request("DELETE", url));
        if (!parsed.success || parsed.data.id !== voiceId) throw invalidResponse();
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
