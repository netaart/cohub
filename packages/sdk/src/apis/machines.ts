import type { MachineEnrollInput, MachineEnrollment, MachineFolders, MachinePairing, MachineRunOutputLink, MachineRunStarted, Machines } from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const path = (name: string) => `/api/me/machines/${encodeURIComponent(name)}`;

export class MachinesApi {
  constructor(private readonly transport: HttpTransport) {}

  /** The user's machines with the Spaces they serve, and the machines shared with them. */
  list() {
    return this.transport.request<Machines>("/api/me/machines");
  }

  /** A one-time code that pairs a machine with this user for 10 minutes. */
  createPairing() {
    return this.transport.request<MachinePairing>("/api/me/machines/pairings", { method: "POST" });
  }

  /** Pair the machine this runs on; keep the returned credential private to it. */
  enroll(input: MachineEnrollInput) {
    return this.transport.request<MachineEnrollment>("/api/machines/enroll", json(input));
  }

  rename(name: string, next: string) {
    return this.transport.request<Machines>(path(name), { ...json({ name: next }), method: "PATCH" });
  }

  /** Forget a machine; the Spaces it served stay, offline. */
  remove(name: string) {
    return this.transport.request<Machines>(path(name), { method: "DELETE" });
  }

  /**
   * Let a user serve their own Spaces from folders the machine allows and run commands on it,
   * as `<your username>/<name>`. Their commands run as the user the machine runs as.
   */
  share(name: string, username: string) {
    return this.transport.request<Machines>(`${path(name)}/grants`, json({ username }));
  }

  /** Stop sharing a machine with a user; their Spaces on it stay, offline. */
  unshare(name: string, userId: string) {
    return this.transport.request<Machines>(`${path(name)}/grants/${encodeURIComponent(userId)}`, { method: "DELETE" });
  }

  /** Remove a machine someone shared with you, by its `<owner>/<name>`; your Spaces on it stay, offline. */
  leave(name: string) {
    return this.transport.request<Machines>(`/api/me/machines/shared/${encodeURIComponent(name)}`, { method: "DELETE" });
  }

  /**
   * The folders a machine allows, or with `folder`, the subfolders of one of them. Here and below,
   * `name` is one of your machines, or `<owner>/<name>` for one shared with you.
   */
  folders(name: string, folder?: string) {
    return this.transport.request<MachineFolders>(`${path(name)}/folders${folder ? `?path=${encodeURIComponent(folder)}` : ""}`);
  }

  /** Serve a local Space from an absolute folder on the machine. */
  serve(name: string, spaceId: string, root: string) {
    return this.transport.request<Machines>(`${path(name)}/spaces/${encodeURIComponent(spaceId)}`, { ...json({ root }), method: "PUT" });
  }

  unserve(name: string, spaceId: string) {
    return this.transport.request<Machines>(`${path(name)}/spaces/${encodeURIComponent(spaceId)}`, { method: "DELETE" });
  }

  /**
   * Run a shell command on a machine, in the home folder of the user it runs as, for as long as it
   * takes. Follow it with `tasks.get`, stop it with `tasks.stop`. Run by an agent with `wake`, its
   * Chat hears when it ends.
   */
  run(name: string, command: string, options: { wake?: boolean } = {}) {
    return this.transport.request<MachineRunStarted>(`${path(name)}/runs`, json({ command, ...(options.wake ? { wake: true } : {}) }));
  }

  /** A short-lived link to a run's whole output, read from its machine. */
  output(taskRunId: string) {
    return this.transport.request<MachineRunOutputLink>(`/api/me/machines/runs/${encodeURIComponent(taskRunId)}/output`);
  }
}
