import type { MachineTransferTicket } from "@cohub/protocol";
import { HttpError, type HttpTransport } from "../transport.js";

export type TransferTarget = string | { id: string; name: string };

export async function transferFile(transport: HttpTransport, ticket: MachineTransferTicket, body?: Blob, signal?: AbortSignal): Promise<Response> {
  const response = await transport.fetchExternal(ticket.url, {
    method: body ? "PUT" : "GET",
    headers: { authorization: `Bearer ${ticket.token}`, ...(body ? { "x-transfer-size": String(body.size) } : {}) },
    redirect: "error",
    body,
    signal,
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { message?: string; error?: string } | null;
    const reason = result?.message ?? result?.error;
    const message = typeof reason === "string" ? reason : `Machine transfer failed (HTTP ${response.status})`;
    throw new HttpError(message, response.status, response.status === 409 ? { message, code: "DESTINATION_EXISTS" } : result);
  }
  if (body) return response;
  const size = response.headers.get("x-transfer-size");
  if (!response.body || !size || !/^\d{1,15}$/.test(size)) {
    await response.body?.cancel();
    throw new Error("Missing machine file size");
  }
  let remaining = Number(size);
  const checked = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new Error("Machine file exceeded its declared size");
      controller.enqueue(chunk);
    },
    flush() {
      if (remaining !== 0) throw new Error("Incomplete machine download");
    },
  }));
  return new Response(checked, { headers: response.headers });
}
