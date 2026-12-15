import { isDeepStrictEqual } from "node:util";
import { taskRuns } from "@cohub/db";
import { blenderRenderSchema } from "@cohub/protocol/task";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod";
import { blenderEnabled, inspectInputs } from "@cohub/core/blender";
import { enqueueRender, renderKey, submit } from "../../blender/queue.js";
import { db } from "../../db/index.js";
import { mayUseConnections } from "../../lib/connection-authority.js";
import { authzDenied, getExecutionPrincipal, useAccountPrincipal } from "../../lib/middleware.js";
import { getRoleForSpaceUser, hasPermission } from "../../permissions.js";
import { isLocalSpace } from "../../space-fs-backend.js";
import { getSpaceRoot } from "../../space-fs.js";

const router = new Hono();
router.post("/:id/blender/renders", bodyLimit({ maxSize: 128 * 1024 }), async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  const spaceId = c.req.param("id");
  const execution = getExecutionPrincipal(c);
  if (!z.uuid().safeParse(spaceId).success || !blenderEnabled(spaceId, user.uuid)) return c.json({ message: "GPU rendering is not enabled" }, 403);
  if (execution && (execution.spaceId !== spaceId || !mayUseConnections(execution))) return authzDenied(c);
  if (await getRoleForSpaceUser(spaceId, user.uuid) !== "host") return authzDenied(c);
  for (const permission of ["command.execute", "file.view", "file.edit"] as const) {
    if (!await hasPermission(user, permission, { spaceId }, { offlineAccess: false })) return authzDenied(c);
  }
  if (await isLocalSpace(spaceId)) return c.json({ message: "GPU rendering requires a cloud Space" }, 409);
  const key = z.uuid().safeParse(c.req.header("Idempotency-Key"));
  const parsed = blenderRenderSchema.safeParse(await c.req.json().catch(() => null));
  if (!key.success || !parsed.success) return c.json({ message: "Invalid render parameters or request ID" }, 400);
  const jobId = renderKey(spaceId, user.uuid, key.data);
  const [prior] = await db.select().from(taskRuns).where(eq(taskRuns.jobId, jobId));
  const spec = parsed.data;
  const create = async () => {
    const files = await inspectInputs(getSpaceRoot(spaceId), spec).catch(() => null);
    if (!files) return c.json({ message: "Check inputs, 16 GiB limit and unused output path" }, 422);
    return await submit(spaceId, user.uuid, jobId, spec, files) ?? c.json({ message: "GPU task quota reached" }, 429);
  };
  const run = prior ?? await create();
  if (run instanceof Response) return run;
  if (!isDeepStrictEqual(spec, run.payload.data?.spec)) return c.json({ message: "Request ID already used for another render" }, 409);
  await enqueueRender(run);
  return c.json({ taskRunId: run.id }, 202);
});

export default router;
