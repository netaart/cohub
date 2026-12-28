import type { AnyNotice, Notice, PushAppId, InboxListResponse, InboxReadTarget, InboxSummary } from "@cohub/protocol";
import type { HttpTransport } from "../transport.js";

export class InboxApi {
  constructor(private readonly transport: HttpTransport, private readonly defaultApp?: PushAppId) {}

  list<A extends PushAppId = "cohub">(options: { app?: A; unread?: boolean; cursor?: string | null; limit?: number } = {}) {
    const params = new URLSearchParams();
    const app = options.app ?? this.defaultApp;
    if (app) params.set("app", app);
    if (options.unread) params.set("unread", "true");
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    const query = params.toString();
    return this.transport.request<InboxListResponse<A extends "cohub" ? Notice : AnyNotice>>(`/api/me/inbox${query ? `?${query}` : ""}`);
  }

  summary(options: { app?: PushAppId } = {}) {
    const app = options.app ?? this.defaultApp;
    return this.transport.request<InboxSummary>(`/api/me/inbox/summary${app ? `?app=${app}` : ""}`);
  }

  markRead(target: InboxReadTarget) {
    const app = target.app ?? this.defaultApp;
    return this.transport.request<{ changed: number; summary: InboxSummary }>("/api/me/inbox/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(app ? { ...target, app } : target),
    });
  }
}
