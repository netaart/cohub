import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import { createInworldVoiceService, VoiceManagementError } from "../generations/inworld-voices.js";
import { authzDenied, getExecutionPrincipal, useAccountPrincipal } from "../lib/middleware.js";

const router = new Hono();
const voices = createInworldVoiceService(process.env);
const designSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(1000),
  previewText: z.string().trim().min(1).max(4000),
  language: z.string().trim().min(1).max(64).optional(),
});
const mutationSchema = z.strictObject({ voiceId: z.string() });

router.post("/:operation", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const execution = getExecutionPrincipal(c);
  if (execution && (execution.appId || !execution.sessionId || !execution.turnId)) return authzDenied(c);

  const operation = c.req.param("operation");
  if (operation !== "design" && operation !== "publish" && operation !== "delete") return c.notFound();

  const body: unknown = await c.req.json().catch(() => null);
  const parsed = (operation === "design" ? designSchema : mutationSchema).safeParse(body);
  if (!parsed.success) return c.json({ message: "Invalid voice management request." }, 400);

  if (!voices) return c.json({ code: "voice_management_disabled", message: "Voice management is disabled." }, 503);

  c.header("Cache-Control", "no-store");
  try {
    if ("prompt" in parsed.data) return c.json(await voices.design(parsed.data), 201);
    if (operation === "publish") return c.json(await voices.publish(parsed.data.voiceId));
    return c.json(await voices.delete(parsed.data.voiceId));
  } catch (error) {
    if (error instanceof VoiceManagementError) return c.json({ code: error.code, message: error.message }, error.status);
    throw error;
  }
});

export default router;
