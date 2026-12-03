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

  /**
   * Start a sign-in: a device code by default, or a sign-in link with `method: "callback"`.
   * Connecting an existing name of the same kind replaces its sign-in.
   */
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

  /** Finish a sign-in link with the address the provider redirected the browser to. */
  completeLogin(id: string, url: string) {
    return this.transport.request<ByokLogin>(`/api/me/byok/logins/${encodeURIComponent(id)}/callback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
  }

  cancelLogin(id: string) {
    return this.transport.request<ByokLogin>(`/api/me/byok/logins/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}
