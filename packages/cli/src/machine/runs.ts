import { type CohubHttpClient, HttpError, MACHINE_RUNS_ROOT } from "@neta-art/cohub";
import { error } from "../output.js";

/**
 * Makes sure the machine serves a runs Space, where `cohub run -m` gives each command its own folder:
 * a local Space named after the machine, reused when one by that name is free, created otherwise.
 */
export async function ensureRunsSpace(client: CohubHttpClient, name: string): Promise<void> {
  const { machines } = await client.machines.list();
  const machine = machines.find((item) => item.name === name);
  if (!machine) error(`Machine "${name}" not found`, `Yours: ${machines.map((item) => item.name).join(", ") || "none"}`);
  if (machine.spaces.some((space) => space.root === MACHINE_RUNS_ROOT)) return;
  const bound = new Set(machines.flatMap((item) => item.spaces.map((space) => space.id)));
  for (const spaceName of [`${name} runs`, `${name} runs ${machine.id.slice(0, 6)}`]) {
    const existing = (await client.spaces.list({ filter: "mine", name: spaceName })).items.find((item) => item.name === spaceName);
    if (existing && bound.has(existing.id)) continue;
    const spaceId = existing?.id ?? (await client.spaces.create({ name: spaceName, config: { sandbox: { provider: "local" } } })).space.id;
    try {
      await client.machines.serve(name, spaceId, MACHINE_RUNS_ROOT);
      return;
    } catch (caught) {
      // A Space of that name that cannot be served from a machine (a cloud Space) leaves the name taken.
      if (existing && caught instanceof HttpError && caught.status === 409) continue;
      throw caught;
    }
  }
  error(`Could not set up a runs Space for ${name}`, `Rename or remove the Spaces named "${name} runs" and try again`);
}
