import { Hono, type Context } from "hono";
import {
  bindMachineSpace,
  createMachinePairing,
  leaveMachine,
  listMachineFolders,
  listMachines,
  MachineRequestError,
  publishMachinesChanged,
  removeMachine,
  renameMachine,
  shareMachine,
  unbindMachineSpace,
  unshareMachine,
} from "../machines.js";
import { isUuid } from "@cohub/protocol";
import { getPrincipal, type AuthUser, type RequestPrincipal } from "../lib/middleware.js";
import { machineCaller, machineRunOutputLink, runOnMachine } from "../machine-runs.js";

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

router.post("/machines/:name/grants", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { username?: unknown } | null;
  if (typeof body?.username !== "string" || !body.username.trim()) return c.json({ message: "username is required" }, 400);
  const username = body.username;
  return respond(c, user.uuid, () => shareMachine(user.uuid, c.req.param("name"), username));
});

router.delete("/machines/:name/grants/:userId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => unshareMachine(user.uuid, c.req.param("name"), c.req.param("userId")));
});

router.delete("/machines/shared/:name{.+}", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => leaveMachine(user.uuid, c.req.param("name")));
});

router.get("/machines/:name/folders", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  try {
    return c.json(await listMachineFolders(user.uuid, c.req.param("name"), c.req.query("path")?.trim() || undefined));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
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

const MAX_COMMAND_LENGTH = 16 * 1024;

function runner(c: Context) {
  const principal = getPrincipal(c);
  return machineCaller(principal) ?? (principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401));
}

router.post("/machines/:name/runs", async (c) => {
  const caller = runner(c);
  if (caller instanceof Response) return caller;
  const body = await c.req.json().catch(() => null) as { command?: unknown; wake?: unknown } | null;
  const command = typeof body?.command === "string" ? body.command.trim() : "";
  if (!command) return c.json({ message: "command is required" }, 400);
  if (command.length > MAX_COMMAND_LENGTH) return c.json({ message: `command is too long; max ${MAX_COMMAND_LENGTH} characters` }, 400);
  try {
    return c.json(await runOnMachine({ ...caller, name: c.req.param("name"), command, wake: body?.wake === true }), 201);
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.get("/machines/runs/:taskRunId/output", async (c) => {
  const caller = runner(c);
  if (caller instanceof Response) return caller;
  const taskRunId = c.req.param("taskRunId");
  if (!isUuid(taskRunId)) return c.json({ message: "No run like that on your machines" }, 404);
  try {
    return c.json(await machineRunOutputLink(caller.userId, taskRunId));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

export default router;
