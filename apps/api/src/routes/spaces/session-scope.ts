import type { Context } from "hono";
import { authzDenied, requireValidId, useAuth } from "../../lib/middleware.js";
import { hasPermission } from "../../permissions.js";
import { getSpaceSessionById } from "../../space-sessions.js";

export async function sessionScope(c: Context, permission: "session.view" | "session.prompt.readonly") {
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
