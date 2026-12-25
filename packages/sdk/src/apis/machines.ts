import type { Machine, MachineDiscovery, MachineEnrollInput, MachineEnrollment, MachineFolders, MachinePairing, MachinePort, MachineRunOutputLink, MachineRunStarted, Machines, MachineTransferTicket } from "@cohub/protocol";
import { transferFile, type TransferTarget } from "./machine-transfer.js";
import type { HttpTransport } from "../transport.js";
import { connectMachineDisplay, requestDisplay, type DisplayTarget, type MachineDisplayInput } from "./machine-display.js";

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const path = (name: string) => `/api/me/machines/${encodeURIComponent(name)}`;

export class MachinesApi {
  constructor(private readonly transport: HttpTransport) {}

  /** The user's machines with the Spaces they serve, and the machines shared with them. */
  list() {
    return this.transport.request<Machines>("/api/me/machines");
  }

  /** Names usable with `run` and their availability, also accessible to authorized Chat agents. */
  discover() {
    return this.transport.request<MachineDiscovery>("/api/me/machines/discover");
  }

  /**
   * Watch and steer your machine's primary screen. The picture starts at once through the relay, and moves to
   * live video, directly between this client and the machine where their networks allow it.
   */
  connectDisplay(machine: DisplayTarget, signal?: AbortSignal) {
    return connectMachineDisplay(this.transport, machine, signal);
  }

  /** Owner only. Pass the machine object to pin the request to its ID across renames. */
  async displaySnapshot(machine: DisplayTarget, signal?: AbortSignal): Promise<Blob> {
    return (await requestDisplay(this.transport, machine, undefined, signal)).blob();
  }

  /** Click at normalized coordinates (0..1) or type into the focused field. */
  async displayInput(machine: DisplayTarget, input: MachineDisplayInput, signal?: AbortSignal): Promise<void> {
    await requestDisplay(this.transport, machine, input, signal);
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
   * `name` is one of your machines, or `<owner>/<name>` for one shared with you. With `all`, on your
   * own machine, every folder; without `folder`, the places to start from.
   */
  folders(name: string, folder?: string, options: { all?: boolean } = {}) {
    const query = new URLSearchParams({ ...(folder ? { path: folder } : {}), ...(options.all ? { all: "true" } : {}) }).toString();
    return this.transport.request<MachineFolders>(`${path(name)}/folders${query ? `?${query}` : ""}`);
  }

  /** Let your machine serve a folder and everything in it, also to people it is shared with. */
  allowFolder(name: string, folder: string) {
    return this.transport.request<{ path: string }>(`${path(name)}/folders`, { ...json({ path: folder }), method: "PUT" });
  }

  /** The ports your machine allows, each open to anyone at its public address over HTTP and WebSocket until it is closed. */
  ports(name: string) {
    return this.transport.request<{ ports: MachinePort[] }>(`${path(name)}/ports`);
  }

  allowPort(name: string, port: number) {
    return this.transport.request<{ ports: MachinePort[] }>(`${path(name)}/ports/${port}`, { method: "PUT" });
  }

  disallowPort(name: string, port: number) {
    return this.transport.request<{ ports: MachinePort[] }>(`${path(name)}/ports/${port}`, { method: "DELETE" });
  }

  /** A short-lived Bearer ticket for one file and one HTTP method. */
  transfer(machine: TransferTarget, file: string, method: "GET" | "PUT", signal?: AbortSignal) {
    const name = typeof machine === "string" ? machine : machine.name;
    const machineId = typeof machine === "string" ? undefined : machine.id;
    return this.transport.request<MachineTransferTicket>(`${path(name)}/transfer`, { ...json({ path: file, method, machineId }), signal });
  }

  /** Create one file without replacing an existing destination. */
  async upload(machine: TransferTarget, file: string, body: Blob, signal?: AbortSignal): Promise<void> {
    const ticket = await this.transfer(machine, file, "PUT", signal);
    await transferFile(this.transport, ticket, body, signal);
  }

  /** Stream a single file. The body rejects if the machine sends an incomplete file. */
  async download(machine: TransferTarget, file: string, signal?: AbortSignal): Promise<Response> {
    const ticket = await this.transfer(machine, file, "GET", signal);
    return transferFile(this.transport, ticket, undefined, signal);
  }

  /** Serve a local Space from an absolute folder on the machine; on your own, this allows the folder. */
  serve(name: string, spaceId: string, root: string) {
    return this.transport.request<Machines>(`${path(name)}/spaces/${encodeURIComponent(spaceId)}`, { ...json({ root }), method: "PUT" });
  }

  unserve(name: string, spaceId: string) {
    return this.transport.request<Machines>(`${path(name)}/spaces/${encodeURIComponent(spaceId)}`, { method: "DELETE" });
  }

  /**
   * Run a shell command on a machine, in the home folder of the user it runs as, for as long as it
   * takes. Follow it with `tasks.get`, stop it with `tasks.stop`. Run by an agent with `wake`, its
   * Chat hears when it ends. Pass a machine object to guard against a reused name.
   */
  run(machine: string | Pick<Machine, "id" | "name">, command: string, options: { wake?: boolean } = {}) {
    const { name, id: machineId } = typeof machine === "string" ? { name: machine, id: undefined } : machine;
    return this.transport.request<MachineRunStarted>(`${path(name)}/runs`, json({ command, machineId, ...(options.wake ? { wake: true } : {}) }));
  }

  /** A short-lived link to a run's whole output, read from its machine. */
  output(taskRunId: string) {
    return this.transport.request<MachineRunOutputLink>(`/api/me/machines/runs/${encodeURIComponent(taskRunId)}/output`);
  }
}
