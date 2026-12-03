import { createHmac, timingSafeEqual } from "node:crypto";
import { INWORLD_VOICE_MODEL } from "@cohub/protocol/generation";
import * as z from "zod";

const receiptPurpose = "cohub:inworld-voice:publish-delete:v1";
const receiptTtlMs = 7 * 24 * 60 * 60 * 1000;
export const voiceIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,255}$/);
const receiptClaims = z.object({
  purpose: z.literal(receiptPurpose),
  model: z.literal(INWORLD_VOICE_MODEL),
  voiceId: voiceIdSchema,
  spaceId: z.string(),
  actorId: z.string(),
  exp: z.number().int(),
});

type ReceiptScope = Pick<z.infer<typeof receiptClaims>, "spaceId" | "actorId">;

export function createVoiceReceipts(key: string, audience: string, now = Date.now) {
  const sign = (payload: string) => createHmac("sha256", key)
    .update(`${receiptPurpose}\n${audience}\n${payload}`)
    .digest("base64url");

  return {
    issue(scope: ReceiptScope, voiceId: string) {
      const exp = now() + receiptTtlMs;
      const payload = Buffer.from(JSON.stringify({
        purpose: receiptPurpose, model: INWORLD_VOICE_MODEL, voiceId, ...scope, exp,
      })).toString("base64url");
      return { receipt: `${payload}.${sign(payload)}`, expiresAt: new Date(exp).toISOString() };
    },
    verify(scope: ReceiptScope, receipt: string): string | null {
      const [payload, signature, extra] = receipt.split(".");
      if (!payload || !signature || extra !== undefined) return null;
      const provided = Buffer.from(signature);
      const expected = Buffer.from(sign(payload));
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

      const claims = receiptClaims.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
      if (!claims.success) return null;
      const { exp, spaceId, actorId, voiceId } = claims.data;
      return exp > now() && spaceId === scope.spaceId && actorId === scope.actorId ? voiceId : null;
    },
  };
}
