import type {
  Connection,
  ConnectionActionFile,
  ConnectionActionResponse,
  ConnectionActivity,
  ConnectionAuthorization,
  ConnectionAuthorizationInput,
  ConnectionAuthorizationStatus,
  ConnectionChat,
  ConnectionCreateInput,
  ConnectionRepositoryAccess,
  ConnectionsResponse,
  ConnectionUpdateInput,
} from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";
import { connectionActionInit, downloadConnectionAction, type ConnectionActionOptions } from "./connection-action.js";

const actionPath = (id: string, action: string) => `/api/me/connections/${encodeURIComponent(id)}/actions/${encodeURIComponent(action)}`;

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

  /** Completes a `mobile` authorization with the code the service's app handed over. */
  grant(id: string, code: string) {
    return this.transport.request<Connection>(
      `/api/me/connections/authorizations/${encodeURIComponent(id)}/grant`,
      json({ code }),
    );
  }

  update(id: string, input: ConnectionUpdateInput) {
    return this.transport.request<Connection>(`/api/me/connections/${encodeURIComponent(id)}`, { ...json(input), method: "PATCH" });
  }

  /** Disconnects it. While Spaces use it as a channel this fails with `connection_in_use`, unless `unbindChannels` removes it from them too. */
  remove(id: string, options: { unbindChannels?: boolean } = {}) {
    const query = options.unbindChannels ? "?unbindChannels=true" : "";
    return this.transport.request<ConnectionsResponse>(`/api/me/connections/${encodeURIComponent(id)}${query}`, { method: "DELETE" });
  }

  removeChannel(id: string, spaceId: string) {
    return this.transport.request<Connection>(
      `/api/me/connections/${encodeURIComponent(id)}/channels/${encodeURIComponent(spaceId)}`,
      { method: "DELETE" },
    );
  }

  /** Scope choices: recent conversations, or accessible repositories for GitHub. */
  async chats(id: string) {
    return (await this.transport.request<{ chats: ConnectionChat[] }>(`/api/me/connections/${encodeURIComponent(id)}/chats`)).chats;
  }

  /** GitHub repository access: all or selected, and how many you can reach. Null for other services. */
  async repositoryAccess(id: string) {
    return (await this.transport.request<{ access: ConnectionRepositoryAccess | null }>(`/api/me/connections/${encodeURIComponent(id)}/repository-access`)).access;
  }

  /** The scopes the connection's app has turned on, or null when its service does not say. */
  async appScopes(id: string) {
    return (await this.transport.request<{ scopes: string[] | null }>(`/api/me/connections/${encodeURIComponent(id)}/app-scopes`)).scopes;
  }

  activity(id: string) {
    return this.transport.request<ConnectionActivity>(`/api/me/connections/${encodeURIComponent(id)}/activity`);
  }

  /** Runs an action and returns its JSON result. Pass `file` for an `upload` action. */
  run<T = unknown>(id: string, action: string, input: Record<string, unknown> = {}, options?: ConnectionActionOptions) {
    return this.transport.request<ConnectionActionResponse<T>>(actionPath(id, action), connectionActionInit(input, options));
  }

  /** Runs a `download` action and returns the file it answered with. */
  download(id: string, action: string, input: Record<string, unknown> = {}): Promise<ConnectionActionFile> {
    return downloadConnectionAction(this.transport, actionPath(id, action), input);
  }
}
