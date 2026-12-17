import { randomUUID } from "node:crypto";
import { spaceSandboxes } from "@cohub/db";
import { RUN_COMMAND_TASK_TYPE } from "@cohub/core/commands";
import { MACHINE_RUNS_ROOT, type MachineRun } from "@cohub/protocol";
import { and, eq } from "drizzle-orm";
import { db } from "./db/index.js";
import { findOwned, MachineRequestError } from "./machines.js";
import { callSandboxRpc } from "./space-sandbox-rpc.js";
import { enqueueTask } from "./tasks.js";

const READY_WAIT_MS = 10_000;

/** The machine's runs Space, once the machine serves it; a Space bound just now gets a moment to come up. */
async function servedRunsSpace(machineId: string, name: string): Promise<string> {
  const deadline = Date.now() + READY_WAIT_MS;
  for (;;) {
    const [runs] = await db
      .select({ spaceId: spaceSandboxes.spaceId, status: spaceSandboxes.status })
      .from(spaceSandboxes)
      .where(and(eq(spaceSandboxes.machineId, machineId), eq(spaceSandboxes.machineRoot, MACHINE_RUNS_ROOT)))
      .limit(1);
    if (!runs) throw new MachineRequestError(409, `${name} has no runs Space; serve a local Space from ${MACHINE_RUNS_ROOT} on it first`);
    if (runs.status === "ready") return runs.spaceId;
    if (Date.now() > deadline) throw new MachineRequestError(409, `${name} is not serving its runs Space; check that it is online with \`cohub machine status\``);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Queue a command on one of the user's machines, in a fresh folder of its runs Space. */
export async function runOnMachine(input: {
  userId: string;
  name: string;
  command: string;
  source: string;
  sourceClientId?: string;
  attribution?: unknown;
}): Promise<MachineRun> {
  const machine = await findOwned(input.userId, input.name);
  const spaceId = await servedRunsSpace(machine.id, machine.name);
  const cwd = randomUUID();
  await callSandboxRpc(spaceId, "fs.mkdir", { path: cwd });
  const { taskRunId } = await enqueueTask({
    type: RUN_COMMAND_TASK_TYPE,
    spaceId,
    userId: input.userId,
    data: {
      command: input.command,
      cwd: `/workspace/${cwd}`,
      source: input.source,
      ...(input.sourceClientId ? { sourceClientId: input.sourceClientId } : {}),
      ...(input.attribution ? { attribution: input.attribution } : {}),
    },
  });
  return { spaceId, taskRunId, cwd };
}
