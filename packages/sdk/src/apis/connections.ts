import type {
  Connection,
  ConnectionActionResponse,
  ConnectionAuthorization,
  ConnectionAuthorizationInput,
  ConnectionAuthorizationStatus,
  ConnectionCreateInput,
  ConnectionsResponse,
} from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export class ConnectionsApi {
  constructor(private readonly transport: HttpTransport) {}

  list() {
    return this.transport.request<ConnectionsResponse>("/api/me/connections");
  }

  create(input: ConnectionCreateInput) {
    return this.transport.request<Connection>("/api/me/connections", json(input));
  }

  authorize(input: ConnectionAuthorizationInput) {
    return this.transport.request<ConnectionAuthorization>("/api/me/connections/authorizations", json(input));
  }

  getAuthorization(id: string) {
    return this.transport.request<ConnectionAuthorizationStatus>(`/api/me/connections/authorizations/${encodeURIComponent(id)}`);
  }

  /** Sends the code a QR sign-in asks for when its state is `code_required`. */
  submitAuthorizationCode(id: string, code: string) {
    return this.transport.request<ConnectionAuthorizationStatus>(
      `/api/me/connections/authorizations/${encodeURIComponent(id)}/code`,
      json({ code }),
    );
  }

  complete(completionId: string) {
    return this.transport.request<Connection>(
      `/api/me/connections/authorizations/${encodeURIComponent(completionId)}/complete`,
      { method: "POST" },
    );
  }

  remove(id: string) {
    return this.transport.request<ConnectionsResponse>(`/api/me/connections/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  run<T = unknown>(id: string, action: string, input: Record<string, unknown> = {}) {
    return this.transport.request<ConnectionActionResponse<T>>(
      `/api/me/connections/${encodeURIComponent(id)}/actions/${encodeURIComponent(action)}`,
      json({ input }),
    );
  }
}
