import type { ByokLogin, ByokLoginInput, ByokProvidersResponse } from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

export class ByokApi {
  constructor(private readonly transport: HttpTransport) {}

  /** The user's own providers, the providers shared with them, and the kinds that can be connected. */
  list() {
    return this.transport.request<ByokProvidersResponse>("/api/me/byok/providers");
  }

  remove(name: string) {
    return this.transport.request<ByokProvidersResponse>(`/api/me/byok/providers/${encodeURIComponent(name)}`, { method: "DELETE" });
  }

  /** Let another user pick this provider's models as `<your username>/<name>`. */
  share(name: string, username: string) {
    return this.transport.request<ByokProvidersResponse>(`/api/me/byok/providers/${encodeURIComponent(name)}/grants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    });
  }

  unshare(name: string, userId: string) {
    return this.transport.request<ByokProvidersResponse>(
      `/api/me/byok/providers/${encodeURIComponent(name)}/grants/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    );
  }

  /** Remove a provider someone shared with you, by its `<owner>/<name>`. */
  leave(name: string) {
    return this.transport.request<ByokProvidersResponse>(`/api/me/byok/shared/${encodeURIComponent(name)}`, { method: "DELETE" });
  }

  /** Start a device-code sign-in. Connecting an existing name of the same kind replaces its credential. */
  startLogin(input: ByokLoginInput) {
    return this.transport.request<ByokLogin>("/api/me/byok/logins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  getLogin(id: string) {
    return this.transport.request<ByokLogin>(`/api/me/byok/logins/${encodeURIComponent(id)}`);
  }

  cancelLogin(id: string) {
    return this.transport.request<ByokLogin>(`/api/me/byok/logins/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}
