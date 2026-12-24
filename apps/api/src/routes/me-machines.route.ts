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
import { machinePorts } from "../machine-ports.js";
import { allowMachineFolder, servableRoot, setMachinePort } from "../machine-settings.js";
import { machineTransferTicket } from "../machine-transfer.js";
import { machineDisplayTicket } from "../machine-display.js";
import { isUuid, MACHINE_COMMAND_MAX_LENGTH } from "@cohub/protocol";
import { getPrincipal, type AuthUser, type RequestPrincipal } from "../lib/middleware.js";
import { discoverMachines } from "../machine-discovery.js";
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

router.post("/machines/:name/display/:action", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  try {
    const ticket = await machineDisplayTicket(user.uuid, c.req.param("name"), c.req.param("action"));
    c.header("cache-control", "private, no-store");
    return c.json(ticket);
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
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

router.get("/machines/:name/ports", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  c.header("Cache-Control", "private, no-store");
  try {
    return c.json(await machinePorts(user.uuid, c.req.param("name")));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

async function changePort(c: Context, allow: boolean) {
  const user = owner(c);
  if (user instanceof Response) return user;
  c.header("Cache-Control", "private, no-store");
  const name = c.req.param("name") ?? "";
  try {
    await setMachinePort(user.uuid, name, c.req.param("port") ?? "", allow);
    return c.json(await machinePorts(user.uuid, name));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
}

router.put("/machines/:name/ports/:port", (c) => changePort(c, true));
router.delete("/machines/:name/ports/:port", (c) => changePort(c, false));

router.put("/machines/:name/folders", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { path?: unknown } | null;
  try {
    return c.json(await allowMachineFolder(user.uuid, c.req.param("name"), body?.path));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.get("/machines/:name/folders", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  try {
    return c.json(await listMachineFolders(user.uuid, c.req.param("name"), c.req.query("path") || undefined, c.req.query("all") === "true"));
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.put("/machines/:name/spaces/:spaceId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { root?: unknown } | null;
  return respond(c, user.uuid, async () => {
    const name = c.req.param("name");
    return bindMachineSpace(user.uuid, name, c.req.param("spaceId"), await servableRoot(user.uuid, name, body?.root));
  });
});

router.delete("/machines/:name/spaces/:spaceId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  return respond(c, user.uuid, () => unbindMachineSpace(user.uuid, c.req.param("name"), c.req.param("spaceId")));
});

function runner(c: Context) {
  const principal = getPrincipal(c);
  return machineCaller(principal) ?? (principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401));
}

router.post("/machines/:name/transfer", async (c) => {
  const caller = runner(c);
  if (caller instanceof Response) return caller;
  try {
    const ticket = await machineTransferTicket(caller.userId, c.req.param("name"), await c.req.json().catch(() => null));
    c.header("Cache-Control", "no-store");
    return c.json(ticket);
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
});

router.get("/machines/discover", async (c) => {
  const caller = runner(c);
  if (caller instanceof Response) return caller;
  if (caller.chat && (!caller.chat.sessionId || !caller.chat.turnId)) return c.json({ message: "forbidden" }, 403);
  c.header("Cache-Control", "no-store");
  return c.json(await discoverMachines(caller.userId));
});

router.post("/machines/:name/runs", async (c) => {
  const caller = runner(c);
  if (caller instanceof Response) return caller;
  const body = await c.req.json().catch(() => null) as { command?: unknown; wake?: unknown; machineId?: unknown } | null;
  const machineId = body?.machineId;
  if (machineId !== undefined && (typeof machineId !== "string" || !isUuid(machineId))) return c.json({ message: "invalid machineId" }, 400);
  const command = typeof body?.command === "string" ? body.command.trim() : "";
  if (!command) return c.json({ message: "command is required" }, 400);
  if (command.length > MACHINE_COMMAND_MAX_LENGTH) return c.json({ message: `command is too long; max ${MACHINE_COMMAND_MAX_LENGTH} characters` }, 400);
  try {
    return c.json(await runOnMachine({ ...caller, name: c.req.param("name"), machineId, command, wake: body?.wake === true }), 201);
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
