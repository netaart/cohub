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
import { inheritedSource } from "../lib/connection-authority.js";
import { getExecutionPrincipal, type AuthUser, type RequestPrincipal } from "../lib/middleware.js";
import { getRequestAttribution } from "../lib/request-attribution.js";
import { getRequestSource } from "../lib/request-source.js";
import { runOnMachine } from "../machine-runs.js";
import { SandboxOfflineError } from "../space-sandbox-rpc.js";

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

router.post("/machines/:name/runs", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json().catch(() => null) as { command?: unknown } | null;
  const command = typeof body?.command === "string" ? body.command.trim() : "";
  if (!command) return c.json({ message: "command is required" }, 400);
  if (command.length > MAX_COMMAND_LENGTH) return c.json({ message: `command is too long; max ${MAX_COMMAND_LENGTH} characters` }, 400);
  try {
    const run = await runOnMachine({
      userId: user.uuid,
      name: c.req.param("name"),
      command,
      source: inheritedSource(getExecutionPrincipal(c)) ?? "command_palette",
      sourceClientId: getRequestSource(c)?.clientId,
      attribution: getRequestAttribution(c),
    });
    return c.json(run, 201);
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    if (error instanceof SandboxOfflineError) return c.json({ message: `${c.req.param("name")} went offline; check it with \`cohub machine status\`` }, 409);
    throw error;
  }
});

export default router;
