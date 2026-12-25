import type { Machine } from "@cohub/protocol";
import { RelayedDisplayConnection, type RelayedDisplayTicket } from "../display-relay.js";
import { HttpError, type HttpTransport } from "../transport.js";

export type DisplayTarget = string | Pick<Machine, "id" | "name">;
export type MachineDisplayInput = { type: "click"; x: number; y: number } | { type: "text"; text: string };
type Ticket = { machineId: string; url: string; token: string };

async function requestTicket<T extends Ticket>(transport: HttpTransport, machine: DisplayTarget, action: "snapshot" | "input" | "live", signal?: AbortSignal): Promise<T> {
  const name = typeof machine === "string" ? machine : machine.name;
  const ticket = await transport.request<T>(`/api/me/machines/${encodeURIComponent(name)}/display/${action}`, { method: "POST", signal });
  if (typeof machine !== "string" && ticket.machineId !== machine.id) throw new Error("Machine changed; select it again");
  return ticket;
}

export async function connectMachineDisplay(transport: HttpTransport, machine: DisplayTarget, signal?: AbortSignal) {
  return RelayedDisplayConnection.open(await requestTicket<Ticket & RelayedDisplayTicket>(transport, machine, "live", signal));
}

export async function requestDisplay(transport: HttpTransport, machine: DisplayTarget, input?: MachineDisplayInput, signal?: AbortSignal) {
  const ticket = await requestTicket(transport, machine, input ? "input" : "snapshot", signal);
  const headers = new Headers({ authorization: `Bearer ${ticket.token}` });
  if (input) headers.set("content-type", "application/json");
  const response = await transport.fetchExternal(ticket.url, {
    method: input ? "POST" : "GET", headers, body: input ? JSON.stringify(input) : undefined, redirect: "error", signal,
  });
  if (!response.ok) {
    const reason = response.headers.get("content-type")?.startsWith("text/plain") ? (await response.text()).trim().slice(0, 300) : "";
    const message = response.status === 403 ? "Screen control is off. Run `cohub machine display enable` on that computer"
      : response.status === 400 ? "Check coordinates (0..1) or text (1..4096 characters)"
      : response.status === 409 ? "Screen is busy; try again"
      : reason || "Screen unavailable. Check the machine, desktop session and permissions";
    throw new HttpError(message, response.status, null);
  }
  return response;
}
