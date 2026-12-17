import { Hono, type Context } from "hono";
import {
  bindMachineSpace,
  createMachinePairing,
  listMachines,
  MachineRequestError,
  publishMachinesChanged,
  removeMachine,
  renameMachine,
  unbindMachineSpace,
} from "../machines.js";
import type { AuthUser, RequestPrincipal } from "../lib/middleware.js";

const router = new Hono();

function owner(c: Context): AuthUser | Response {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "user") return principal.user;
  return principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401);
}

/** Run a change, tell everyone affected, and answer with the caller's lists. */
async function respond(c: Context, userId: string, change: () => Promise<Iterable<string>>) {
  try {
    const affected = await change();
    await publishMachinesChanged(affected);
    return c.json(await listMachines(userId));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
}

router.get("/machines", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return c.json(await listMachines(user.uuid));
});

router.post("/machines/pairings", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  try {
    return c.json(await createMachinePairing(user.uuid), 201);
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.patch("/machines/:name", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { name?: unknown } | null;
  if (typeof body?.name !== "string") return c.json({ message: "name is required" }, 400);
  const next = body.name.trim();
  return respond(c, user.uuid, () => renameMachine(user.uuid, c.req.param("name"), next));
});

router.delete("/machines/:name", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => removeMachine(user.uuid, c.req.param("name")));
});

router.put("/machines/:name/spaces/:spaceId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { root?: unknown } | null;
  return respond(c, user.uuid, () => bindMachineSpace(user.uuid, c.req.param("name"), c.req.param("spaceId"), body?.root));
});

router.delete("/machines/:name/spaces/:spaceId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => unbindMachineSpace(user.uuid, c.req.param("name"), c.req.param("spaceId")));
});

export default router;
