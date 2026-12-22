import { Hono, type Context } from "hono";
import { MACHINE_SPACES_MAX, machineRunsReportSchema } from "@cohub/protocol";
import { isUuidLike } from "@cohub/protocol/identifiers";
import { MACHINE_CREDENTIAL_HEADER, RELAY_CALLBACK_HEADER, type RelayEvent, type RelayServing } from "@cohub/protocol/relay";
import { verifyRelayCallbackToken } from "@cohub/sandbox-client";
import {
  authenticateMachine,
  enrollMachine,
  issueMachineToken,
  machineAssignments,
  machineConnected,
  machineDisconnected,
  machineEvents,
  MachineRequestError,
  machineServing,
  parseEnrollInput,
  requireRelay,
} from "../machines.js";
import { issueMachineRuntimeToken } from "../machine-runtime.js";
import { syncMachineRuns } from "../machine-runs.js";

const router = new Hono();

async function guarded(c: Context, run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof MachineRequestError) return c.json({ message: error.message }, error.status);
    throw error;
  }
}

router.post("/enroll", (c) => guarded(c, async () => {
  const input = parseEnrollInput(await c.req.json().catch(() => null));
  if (typeof input === "string") return c.json({ message: input }, 400);
  return c.json(await enrollMachine(input), 201);
}));

router.post("/token", (c) => guarded(c, async () => {
  const machine = await authenticateMachine(c.req.header(MACHINE_CREDENTIAL_HEADER));
  const body = await c.req.json().catch(() => null) as { version?: unknown; instance?: unknown } | null;
  const instance = typeof body?.instance === "string" && /^[0-9a-f-]{16,64}$/.test(body.instance) ? body.instance : undefined;
  return c.json(await issueMachineToken(machine, typeof body?.version === "string" ? body.version : undefined, instance));
}));

router.get("/spaces", (c) => guarded(c, async () => {
  const machine = await authenticateMachine(c.req.header(MACHINE_CREDENTIAL_HEADER));
  return c.json(await machineAssignments(machine.id));
}));

router.post("/spaces/:spaceId/runtime-token", (c) => guarded(c, async () => {
  const machine = await authenticateMachine(c.req.header(MACHINE_CREDENTIAL_HEADER));
  const spaceId = c.req.param("spaceId");
  if (!isUuidLike(spaceId)) return c.json({ message: "Space not found" }, 404);
  return c.json(await issueMachineRuntimeToken(machine, spaceId));
}));

router.post("/runs/sync", (c) => guarded(c, async () => {
  const machine = await authenticateMachine(c.req.header(MACHINE_CREDENTIAL_HEADER));
  const report = machineRunsReportSchema.safeParse(await c.req.json().catch(() => null));
  if (!report.success) return c.json({ message: "running and ended are required" }, 400);
  return c.json(await syncMachineRuns(machine, report.data));
}));

function relayMachine(c: Context): string | Response {
  const machineId = verifyRelayCallbackToken(requireRelay().secret, c.req.header(RELAY_CALLBACK_HEADER));
  return machineId ?? c.json({ message: "unauthorized" }, 401);
}

const connectionId = (body: { connectionId?: unknown } | null) =>
  typeof body?.connectionId === "string" && body.connectionId.length <= 64 ? body.connectionId : null;

function parseServing(value: unknown): RelayServing | null {
  if (!Array.isArray(value) || value.length > MACHINE_SPACES_MAX) return null;
  const serving: RelayServing = [];
  for (const item of value as Array<{ spaceId?: unknown; error?: unknown; binding?: unknown }>) {
    if (typeof item?.spaceId !== "string") return null;
    const binding = typeof item.binding === "string" && item.binding && item.binding.length <= 64 ? item.binding : undefined;
    serving.push({
      spaceId: item.spaceId,
      ...(typeof item.error === "string" && item.error ? { error: item.error } : {}),
      ...(binding ? { binding } : {}),
    });
  }
  return serving;
}

router.post("/relay/connected", (c) => guarded(c, async () => {
  const machineId = relayMachine(c);
  if (machineId instanceof Response) return machineId;
  const body = await c.req.json().catch(() => null) as { connectionId?: unknown; instance?: unknown } | null;
  const id = connectionId(body);
  if (!id) return c.json({ message: "connectionId is required" }, 400);
  const instance = typeof body?.instance === "string" && body.instance.length <= 64 ? body.instance : undefined;
  return await machineConnected(machineId, id, instance) ? c.json({ ok: true }) : c.json({ message: "machine was removed" }, 404);
}));

router.post("/relay/serving", (c) => guarded(c, async () => {
  const machineId = relayMachine(c);
  if (machineId instanceof Response) return machineId;
  const body = await c.req.json().catch(() => null) as { connectionId?: unknown; spaces?: unknown } | null;
  const id = connectionId(body);
  const serving = parseServing(body?.spaces);
  if (!id || !serving) return c.json({ message: "connectionId and spaces are required" }, 400);
  await machineServing(machineId, id, serving);
  return c.json({ ok: true });
}));

const MAX_EVENTS = 1000;

function parseEvents(value: unknown): RelayEvent[] | null {
  if (!Array.isArray(value) || value.length > MAX_EVENTS) return null;
  const events: RelayEvent[] = [];
  for (const item of value as Array<{ space?: unknown; type?: unknown; payload?: unknown }>) {
    if (typeof item?.space !== "string" || typeof item.type !== "string") return null;
    events.push({ space: item.space, type: item.type, payload: item.payload });
  }
  return events;
}

router.post("/relay/events", (c) => guarded(c, async () => {
  const machineId = relayMachine(c);
  if (machineId instanceof Response) return machineId;
  const body = await c.req.json().catch(() => null) as { connectionId?: unknown; events?: unknown } | null;
  const id = connectionId(body);
  const events = parseEvents(body?.events);
  if (!id || !events) return c.json({ message: "connectionId and events are required" }, 400);
  await machineEvents(machineId, id, events);
  return c.json({ ok: true });
}));

router.post("/relay/disconnected", (c) => guarded(c, async () => {
  const machineId = relayMachine(c);
  if (machineId instanceof Response) return machineId;
  const id = connectionId(await c.req.json().catch(() => null));
  if (!id) return c.json({ message: "connectionId is required" }, 400);
  await machineDisconnected(machineId, id);
  return c.json({ ok: true });
}));

export default router;
