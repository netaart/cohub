import { CohubHttpClient, type MachineRuntimeToken } from "@neta-art/cohub";
import { AuthRequiredError } from "../auth.js";
import { readMachineConfig } from "./local.js";

/** Renewed this long before it ends, so one is never sent as it expires. */
const RENEW_BEFORE_MS = 2 * 60_000;

/** A Runtime a machine starts is the machine's own, not that of whoever is signed in on the computer. */
export const machineIdentity = (machineId: string) => `machine:${machineId}`;

/** Signs one Space's Runtime in with this machine's credential, which opens only that Space. */
export function machineRuntimeAccess(spaceId: string) {
  let current: MachineRuntimeToken | null = null;
  let pending: Promise<string> | null = null;
  const request = async () => {
    const config = readMachineConfig();
    if (!config) throw new AuthRequiredError("This computer is no longer paired");
    const response = await fetch(new URL(`/api/machines/spaces/${spaceId}/runtime-token`, config.apiUrl), {
      method: "POST",
      headers: { "x-machine-credential": config.credential },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const { message } = await response.json().catch(() => ({})) as { message?: string };
      const reason = message ?? `HTTP ${response.status}`;
      // A 404 is an API from before machines ran Harnesses, which may be updated while this runs.
      throw [401, 403].includes(response.status) ? new AuthRequiredError(reason) : new Error(`Cannot sign this machine in: ${reason}`);
    }
    current = await response.json() as MachineRuntimeToken;
    return current.token;
  };
  const token = (forceRefresh = false): Promise<string> => {
    if (!forceRefresh && current && Date.parse(current.expiresAt) - Date.now() > RENEW_BEFORE_MS) return Promise.resolve(current.token);
    pending ??= request().finally(() => { pending = null; });
    return pending;
  };
  return { token, client: new CohubHttpClient({ getAccessToken: ({ forceRefresh } = {}) => token(forceRefresh) }) };
}
