import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AskError } from "@cohub/core/asks";
import { ASK_POLL_MAX_MS, askAnswersSchema, createAskSchema } from "@cohub/protocol";
import { askService } from "../../asks.js";
import { readCallerTurn, readLocalCallerTurn } from "../../caller-turn.js";
import { authzDenied, getAppSessionPrincipal, getExecutionPrincipal, getPreviewSessionPrincipal, requireValidId, useAuth } from "../../lib/middleware.js";
import { getRequestSource } from "../../lib/request-source.js";
import { hasPermission } from "../../permissions.js";
import { getSpaceSessionById } from "../../space-sessions.js";

const router = new Hono();
const limit = bodyLimit({ maxSize: 128 * 1024, onError: (c) => c.json({ code: "ask_too_large", message: "Ask body is too large" }, 413) });

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

const askErrorResponse = (c: Context, error: unknown) => {
  if (error instanceof AskError) return c.json({ code: error.code, message: error.message, ...(error.ask ? { ask: error.ask } : {}) }, error.status);
  throw error;
};

const delegateOf = (c: Context) => {
  const execution = getExecutionPrincipal(c);
  if (execution) return { turnId: execution.turnId };
  return getAppSessionPrincipal(c) || getPreviewSessionPrincipal(c) ? { turnId: null } : undefined;
};

async function sessionScope(c: Context, permission: "session.view" | "session.prompt.readonly") {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id") ?? "";
  const sessionId = c.req.param("sessionId") ?? "";
  if (!requireValidId(spaceId) || !requireValidId(sessionId)) return c.json({ message: "Session not found" }, 404);
  const session = await getSpaceSessionById(sessionId);
  if (!session || session.spaceId !== spaceId) return c.json({ message: "Session not found" }, 404);
  if (!(await hasPermission(user, permission, { spaceId, sessionId }))) return authzDenied(c);
  return { user, spaceId, sessionId };
}

router.post("/:id/sessions/:sessionId/asks", limit, async (c) => {
  const scope = await sessionScope(c, "session.prompt.readonly");
  if (scope instanceof Response) return scope;
  const parsed = createAskSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ code: "invalid_ask", message: parsed.error.issues[0]?.message ?? "Invalid ask" }, 400);
  const asking = await readCallerTurn(c, scope.sessionId);
  const local = asking ? null : await readLocalCallerTurn(c, scope.spaceId, scope.sessionId);
  if ((asking && !asking.reachable) || (local && !local.answererId)) {
    return c.json({ code: "ask_unanswerable", message: "Nobody can answer here; ask in your reply instead" }, 422);
  }
  try {
    const ask = await askService.create({
      ...parsed.data,
      spaceId: scope.spaceId,
      sessionId: scope.sessionId,
      userId: scope.user.uuid,
      turnId: asking?.turnId ?? local?.turnId ?? null,
      toolCallId: asking?.toolCallId ?? null,
      ...(local?.answererId ? { live: { answererId: local.answererId } } : {}),
      requestSource: getRequestSource(c),
      initiator: asking || local ? "agent" : getExecutionPrincipal(c) || getAppSessionPrincipal(c) ? "automation" : "human",
    });
    return c.json({ ask }, 201);
  } catch (error) {
    return askErrorResponse(c, error);
  }
});

router.get("/:id/sessions/:sessionId/asks", async (c) => {
  const scope = await sessionScope(c, "session.view");
  if (scope instanceof Response) return scope;
  const status = c.req.query("status") === "all" ? "all" : "pending";
  return c.json({ asks: await askService.list(scope.sessionId, scope.user.uuid, { status }) });
});

router.get("/:id/sessions/:sessionId/asks/:askId", async (c) => {
  const scope = await sessionScope(c, "session.view");
  if (scope instanceof Response) return scope;
  const askId = c.req.param("askId");
  if (!requireValidId(askId)) return c.json({ code: "ask_not_found", message: "Ask not found" }, 404);
  const waitMs = Math.min(Math.max(Number(c.req.query("waitMs")) || 0, 0), ASK_POLL_MAX_MS);
  try {
    const ask = await askService.get(scope.sessionId, askId, scope.user.uuid, { waitMs, signal: c.req.raw.signal });
    return c.json({ ask });
  } catch (error) {
    return askErrorResponse(c, error);
  }
});

router.post("/:id/sessions/:sessionId/asks/:askId/answer", limit, async (c) => {
  const scope = await sessionScope(c, "session.view");
  if (scope instanceof Response) return scope;
  // An agent, hook or App acting for someone must not answer in their name.
  if (getExecutionPrincipal(c) || getAppSessionPrincipal(c) || getPreviewSessionPrincipal(c)) {
    return c.json({ code: "ask_answer_requires_person", message: "Asks are answered by a person, not an agent" }, 403);
  }
  const askId = c.req.param("askId");
  if (!requireValidId(askId)) return c.json({ code: "ask_not_found", message: "Ask not found" }, 404);
  const parsed = askAnswersSchema.safeParse(record(await c.req.json().catch(() => null)).answers);
  if (!parsed.success) return c.json({ code: "invalid_answer", message: parsed.error.issues[0]?.message ?? "Invalid answers" }, 400);
  try {
    return c.json({ ask: await askService.answer(scope.sessionId, askId, scope.user.uuid, parsed.data) });
  } catch (error) {
    return askErrorResponse(c, error);
  }
});

router.post("/:id/sessions/:sessionId/asks/:askId/cancel", async (c) => {
  const scope = await sessionScope(c, "session.view");
  if (scope instanceof Response) return scope;
  const askId = c.req.param("askId");
  if (!requireValidId(askId)) return c.json({ code: "ask_not_found", message: "Ask not found" }, 404);
  try {
    return c.json({ ask: await askService.dismiss(scope.sessionId, askId, scope.user.uuid, { delegate: delegateOf(c) }) });
  } catch (error) {
    return askErrorResponse(c, error);
  }
});

export default router;
