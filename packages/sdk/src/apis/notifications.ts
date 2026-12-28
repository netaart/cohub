import type { NotificationSendRequest, NotificationScope, PushAppId, PushTargetRegistration, PushTargetRemoval, NotificationConfig, NotificationPreferences, NotificationPreferencesPatch, PushTargetInput } from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

const json = (method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export class NotificationsApi {
  private readonly bindings = new Map<string, PushTargetRemoval>();
  constructor(
    private readonly transport: HttpTransport,
    private readonly session?: () => string | number | null,
    private readonly defaultApp?: PushAppId,
  ) {}

  /** Trusted servers only. Never ship the secret in client code. */
  send(request: NotificationSendRequest, secret: string) {
    return this.transport.request<{ ok: true }>("/api/internal/notifications/send", {
      method: "POST", accessToken: null, redirect: "error", credentials: "omit",
      headers: { "Content-Type": "application/json", "x-notification-secret": secret },
      body: JSON.stringify(request),
    });
  }

  preferences(scope: NotificationScope = {}) {
    const params = new URLSearchParams();
    if (scope.scopeType) params.set("scopeType", scope.scopeType);
    if (scope.scopeId) params.set("scopeId", scope.scopeId);
    return this.transport.request<NotificationPreferences>(`/api/me/notification-preferences${params.size ? `?${params}` : ""}`);
  }

  updatePreferences(patch: NotificationPreferencesPatch) {
    return this.transport.request<NotificationPreferences>("/api/me/notification-preferences", json("PATCH", patch));
  }

  async registerPushTarget(target: PushTargetInput) {
    const { deviceId } = target;
    const app = target.app ?? this.defaultApp;
    const key = JSON.stringify([this.session?.(), deviceId]);
    const cached = this.bindings.get(key);
    const environment = target.environment ?? (app === "neta" ? cached?.environment : undefined);
    const firebaseProjectId = target.firebaseProjectId ?? (app === "neta" ? cached?.firebaseProjectId : undefined);
    const expectedBindingVersion = target.expectedBindingVersion ??
      ((app === "neta" || cached?.app === "neta") && (!firebaseProjectId || cached?.firebaseProjectId === firebaseProjectId)
        ? cached?.bindingVersion
        : undefined);
    const payload: PushTargetInput = {
      ...target,
      ...(app ? { app } : {}),
      ...(environment ? { environment } : {}),
      ...(firebaseProjectId ? { firebaseProjectId } : {}),
      ...(expectedBindingVersion !== undefined ? { expectedBindingVersion } : {}),
    };
    const result = await this.transport.request<PushTargetRegistration>("/api/me/push-targets", json("PUT", payload));
    const resolvedApp = result.app ?? app;
    if (resolvedApp === "neta" && result.bindingVersion > (this.bindings.get(key)?.bindingVersion ?? 0)) {
      this.bindings.set(key, {
        app: "neta",
        environment: result.environment ?? environment ?? undefined,
        firebaseProjectId: result.firebaseProjectId ?? firebaseProjectId ?? undefined,
        bindingVersion: result.bindingVersion,
      });
    }
    return result;
  }

  async unregisterPushTarget(deviceId: string, scope?: PushTargetRemoval) {
    const key = JSON.stringify([this.session?.(), deviceId]);
    const cached = this.bindings.get(key);
    const defaultScope = this.defaultApp === "neta" ? { app: "neta" as const } : {};
    const removal = scope?.app === "cohub" ? scope : { ...defaultScope, ...cached, ...scope };
    const params = new URLSearchParams();
    for (const name of ["app", "environment", "firebaseProjectId", "bindingVersion"] as const) {
      const value = removal[name];
      if (value !== undefined) params.set(name, String(value));
    }
    const path = `/api/me/push-targets/${encodeURIComponent(deviceId)}${params.size ? `?${params}` : ""}`;
    const result = await this.transport.request<{ ok: true }>(path, { method: "DELETE" });
    if (removal.app === "neta" && this.bindings.get(key)?.bindingVersion === removal.bindingVersion) this.bindings.delete(key);
    return result;
  }

  setLocale(locale: string) {
    return this.transport.request<{ ok: true }>("/api/me/locale", json("PUT", { locale }));
  }

  config() {
    return this.transport.request<NotificationConfig>("/api/notifications/config");
  }

  unsubscribe(token: string) {
    return this.transport.request<{ ok: true }>("/api/notifications/unsubscribe", json("POST", { token }));
  }
}
