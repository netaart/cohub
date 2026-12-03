import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import { createInworldVoiceService, VoiceManagementError } from "../generations/inworld-voices.js";
import { authzDenied, getExecutionPrincipal, useAccountPrincipal } from "../lib/middleware.js";
import { hasPermission } from "../permissions.js";

const router = new Hono();
const voices = createInworldVoiceService(process.env);
const scope = { spaceId: z.uuid() };
const designSchema = z.strictObject({
  ...scope,
  prompt: z.string().trim().min(1).max(1000),
  previewText: z.string().trim().min(1).max(4000),
  language: z.string().trim().min(1).max(64).optional(),
});
const mutationSchema = z.strictObject({ ...scope, receipt: z.string().min(1).max(2048) });

router.post("/:operation", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const operation = c.req.param("operation");
  if (operation !== "design" && operation !== "publish" && operation !== "delete") return c.notFound();

  const body: unknown = await c.req.json().catch(() => null);
  const parsed = (operation === "design" ? designSchema : mutationSchema).safeParse(body);
  if (!parsed.success) return c.json({ message: "Invalid voice management request." }, 400);

  const { spaceId } = parsed.data;
  const execution = getExecutionPrincipal(c);
  if (execution && (execution.spaceId !== spaceId || execution.appId || !execution.sessionId || !execution.turnId)) {
    return authzDenied(c);
  }
  const permissionOptions = { offlineAccess: false };
  if (!(await hasPermission(user, "generation.create", { spaceId }, permissionOptions))) return authzDenied(c);
  const context = execution?.sessionId ? { spaceId, sessionId: execution.sessionId } : { spaceId };
  if (!(await hasPermission(user, "session.prompt.fullaccess", context, permissionOptions))) return authzDenied(c);
  if (!voices) return c.json({ code: "voice_management_disabled", message: "Voice management is disabled." }, 503);

  c.header("Cache-Control", "no-store");
  const receiptScope = { spaceId, actorId: user.uuid };
  try {
    if ("prompt" in parsed.data) return c.json(await voices.design(receiptScope, parsed.data), 201);
    if (operation === "publish") return c.json(await voices.publish(receiptScope, parsed.data.receipt));
    return c.json(await voices.delete(receiptScope, parsed.data.receipt));
  } catch (error) {
    if (error instanceof VoiceManagementError) return c.json({ code: error.code, message: error.message }, error.status);
    throw error;
  }
});

export default router;
