import { Hono, type Context } from "hono";
import { isUuid } from "@cohub/protocol";
import { authzDenied, getPrincipal } from "../../lib/middleware.js";
import { hasPermission } from "../../permissions.js";
import { clearHookState, inspectHookSettings } from "../../prompt-hooks.js";
import { sessionScope } from "./session-scope.js";

const router = new Hono();
const path = "/:id/sessions/:sessionId/hook-settings";

async function personalScope(c: Context) {
  c.header("Cache-Control", "private, no-store");
  if (getPrincipal(c)?.type !== "user") return authzDenied(c);
  return sessionScope(c, "session.view");
}

router.get(path, async c => {
  const scope = await personalScope(c);
  if (scope instanceof Response) return scope;
  const { spaceId, sessionId, user } = scope;
  const canViewFiles = await hasPermission(user, "file.view", { spaceId });
  return c.json({ items: await inspectHookSettings(spaceId, sessionId, user.uuid, canViewFiles) });
});

router.delete(`${path}/:revision`, async c => {
  const scope = await personalScope(c);
  if (scope instanceof Response) return scope;
  const revision = c.req.param("revision");
  if (!isUuid(revision)) return c.json({ message: "Invalid revision" }, 400);
  if (!await clearHookState(scope.sessionId, scope.user.uuid, revision)) return c.json({ message: "State changed; refresh and try again" }, 409);
  return c.json({ ok: true });
});

export default router;
