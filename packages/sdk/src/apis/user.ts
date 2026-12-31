import { LIKED_LABEL_NAME, LIKED_LABEL_SYSTEM_KEY, PINNED_LABEL_NAME, PINNED_LABEL_SYSTEM_KEY, type LikeResourceType } from "@cohub/protocol";
import { contributionPath } from "../contributions.js";
import type { ContributionHistory, ContributionPage, ContributionQuery } from "../types.js";
import { isMetadataNamespace } from "@cohub/protocol/public-identifiers";
import { HttpError, type HttpTransport, type Fetch } from "../transport.js";
import type { UserAppFilter, UserCronJobFilter } from "@cohub/protocol";
import type { LabelAssignmentRecord, UserAppListItem, UserCronJobListItem, UserListOptions, UserListPage, LabelListItem, LabelResourceType, MeResponse, SessionArchiveFilter, SessionRecord, SpaceRecord, UserActivityQuery, UserActivityResponse, UserProfile, UserRulesResponse, UserSessionListItem, UserSessionsResponse, UserSessionSourceKey } from "../types.js";
import type { UserMetadata, UserMetadataUpdate } from "../types.js";
import type { SessionInitiator } from "@cohub/protocol/model";

function userListQuery(options: UserListOptions<string>) {
  const params = new URLSearchParams();
  if (options.filter) params.set("filter", options.filter);
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  return query ? `?${query}` : "";
}

const usageDate = (value: string | Date) => value instanceof Date ? value.toISOString() : value;

function metadataPath(namespace: string) {
  if (!isMetadataNamespace(namespace)) throw new Error("Invalid metadata namespace");
  return `/api/me/metadata/${namespace}`;
}

export class UserApi {
  readonly labels: UserLabelsApi;
  readonly likes: UserLikesApi;
  readonly pins: UserPinsApi;

  constructor(
    private readonly transport: HttpTransport,
    private readonly transportBaseUrl: string,
    private readonly setStoredAuthToken?: (token: string) => void,
    private readonly clearStoredAuthToken?: () => void,
  ) {
    this.labels = new UserLabelsApi(transport);
    this.likes = new UserLikesApi(this.labels);
    this.pins = new UserPinsApi(transport, this.labels);
  }

  contributions(options: ContributionQuery = {}) {
    return this.transport.request<ContributionPage>(contributionPath("/api/me", options));
  }

  contributionHistory(options: ContributionQuery & { peerId: string; filter: "user" | "space" }) {
    return this.transport.request<ContributionHistory>(contributionPath("/api/me", options));
  }

  getMe(
    options?: Fetch | { fetch?: Fetch; skipUnauthorizedHandler?: boolean },
  ) {
    const init =
      typeof options === "function" ? { fetch: options } : options;
    return this.transport.request<MeResponse>("/api/me", init);
  }

  updateProfile(input: { displayName?: string; avatarUrl?: string | null; username?: string | null }) {
    return this.transport.request<{ profile: UserProfile }>("/api/me/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  getMetadata(namespace: string) {
    return this.transport.request<UserMetadata>(metadataPath(namespace));
  }

  updateMetadata({ namespace, public: visible, private: personal }: UserMetadataUpdate) {
    return this.transport.request<UserMetadata>(metadataPath(namespace), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ public: visible, private: personal }, (_, value) => {
        if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Metadata numbers must be finite");
        return value;
      }),
    });
  }

  /** Ends this account's storefront sign-ins on every App origin and device. */
  revokeAppBrowserSessions() {
    return this.transport.request<void>("/api/me/app-browser-sessions", { method: "DELETE" });
  }

  getRules(customFetch?: Fetch) {
    return this.transport.request<UserRulesResponse>("/api/me/rules", {
      method: "GET",
      fetch: customFetch,
    });
  }

  listSessions(optionsOrFetch?: { limit?: number; cursor?: string | null; source?: readonly UserSessionSourceKey[] | null; initiator?: readonly SessionInitiator[] | null; includeForks?: boolean; archived?: SessionArchiveFilter } | Fetch, customFetch?: Fetch) {
    const options = typeof optionsOrFetch === "function" ? undefined : optionsOrFetch;
    const fetch = typeof optionsOrFetch === "function" ? optionsOrFetch : customFetch;
    const params = new URLSearchParams();
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.cursor) params.set("cursor", options.cursor);
    if (options?.source?.length) params.set("source", options.source.join(","));
    if (options?.initiator?.length) params.set("initiator", options.initiator.join(","));
    if (options?.includeForks) params.set("includeForks", "1");
    if (options?.archived && options.archived !== "exclude") params.set("archived", options.archived);
    const query = params.toString();
    return this.transport.request<UserSessionsResponse>(
      `/api/me/sessions${query ? `?${query}` : ""}`,
      { fetch },
    );
  }

  listApps(options: UserListOptions<UserAppFilter> = {}) {
    return this.transport.request<UserListPage<UserAppListItem>>(`/api/me/apps${userListQuery(options)}`);
  }

  listCronJobs(options: UserListOptions<UserCronJobFilter> = {}) {
    return this.transport.request<UserListPage<UserCronJobListItem>>(`/api/me/cron-jobs${userListQuery(options)}`);
  }

  getSession(sessionId: string, customFetch?: Fetch) {
    return this.transport.request<{ space: SpaceRecord; session: SessionRecord }>(
      `/api/sessions/${sessionId}`,
      { fetch: customFetch },
    );
  }

  getActivity(options: UserActivityQuery = {}, customFetch?: Fetch) {
    const params = new URLSearchParams();
    if (options.days !== undefined) params.set("days", String(options.days));
    if (options.from !== undefined) params.set("from", usageDate(options.from));
    if (options.to !== undefined) params.set("to", usageDate(options.to));
    const query = params.toString();
    return this.transport.request<UserActivityResponse>(
      `/api/me/activity${query ? `?${query}` : ""}`,
      { fetch: customFetch },
    );
  }

  async setAuthToken(token: string) {
    const trimmedToken = token.trim();
    const response = await fetch(
      this.transportBaseUrl ? `${this.transportBaseUrl}/api/me` : "/api/me",
      {
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
        },
      },
    );

    if (!response.ok) {
      const contentType = response.headers.get("content-type") ?? "";
      const body = contentType.includes("application/json")
        ? await response.json().catch(() => null)
        : await response.text().catch(() => response.statusText);
      const message =
        typeof body === "string" ? body : JSON.stringify(body ?? null);
      throw new HttpError(message || response.statusText, response.status, body);
    }

    this.setStoredAuthToken?.(trimmedToken);
    return response.json();
  }

  async clearAuthToken() {
    this.clearStoredAuthToken?.();
    return null;
  }
}

/** User-scoped labels — same label/assignment model as space labels, but private to the viewer. */
export class UserLabelsApi {
  constructor(private readonly transport: HttpTransport) {}

  list() {
    return this.transport.request<{ labels: LabelListItem[] }>("/api/me/labels");
  }

  create(labelRef: string) {
    return this.transport.request<{ labels: LabelListItem[] }>("/api/me/labels", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labelRef }) });
  }

  resolve(labelRefs: string[]) {
    return this.transport.request<{ labels: LabelListItem[] }>("/api/me/labels/resolve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labelRefs }) });
  }

  update(labelRef: string, input: { name?: string; parentRef?: string | null; rank?: number }) {
    return this.transport.request<{ label: LabelListItem }>("/api/me/labels/by-ref", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labelRef, ...input }) });
  }

  delete(labelRef: string) {
    return this.transport.request<{ ok: true }>(`/api/me/labels/by-ref?${new URLSearchParams({ ref: labelRef })}`, { method: "DELETE" });
  }

  reorder(labelRefs: string[]) {
    return this.transport.request<{ labels: LabelListItem[] }>("/api/me/labels/reorder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labelRefs }) });
  }

  patchResources(resourceRefs: string[], input: { addLabelRefs?: string[]; removeLabelRefs?: string[] }) {
    return this.transport.request<{ resourceRefs: string[]; affectedLabelIds: string[] }>("/api/me/resources/space/labels/batch", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resourceRefs, ...input }) });
  }

  getResourceLabels(resourceType: LabelResourceType, resourceRef: string) {
    const params = new URLSearchParams({ resourceRef });
    return this.transport.request<{ assignments: LabelAssignmentRecord[] }>(
      `/api/me/resources/${resourceType}/labels?${params.toString()}`,
    );
  }

  reorderResources(labelRef: string, resourceType: LabelResourceType, resourceRefs: string[]) {
    return this.transport.request<{ resourceRefs: string[] }>("/api/me/labels/by-ref/resources/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labelRef, resourceType, resourceRefs }),
    });
  }

  patchResourceLabels(resourceType: LabelResourceType, resourceRef: string, input: { addLabelRefs?: string[]; removeLabelRefs?: string[] }) {
    const params = new URLSearchParams({ resourceRef });
    return this.transport.request<{ assignments: LabelAssignmentRecord[] }>(
      `/api/me/resources/${resourceType}/labels?${params.toString()}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    );
  }
}

const hasLike = ({ assignments }: { assignments: LabelAssignmentRecord[] }) =>
  assignments.some((assignment) => assignment.labelSystemKey === LIKED_LABEL_SYSTEM_KEY);

export class UserLikesApi {
  constructor(private readonly labels: UserLabelsApi) {}

  async isLiked(resourceType: LikeResourceType, resourceId: string): Promise<boolean> {
    return hasLike(await this.labels.getResourceLabels(resourceType, resourceId));
  }

  async set(resourceType: LikeResourceType, resourceId: string, liked: boolean): Promise<boolean> {
    const patch = liked ? { addLabelRefs: [LIKED_LABEL_NAME] } : { removeLabelRefs: [LIKED_LABEL_NAME] };
    return hasLike(await this.labels.patchResourceLabels(resourceType, resourceId, patch));
  }
}

export class UserPinsApi {
  constructor(private readonly transport: HttpTransport, private readonly labels: UserLabelsApi) {}

  listSessions(customFetch?: Fetch) {
    return this.transport.request<{ sessions: UserSessionListItem[] }>("/api/me/sessions/pinned", { fetch: customFetch });
  }

  async setSession(sessionId: string, pinned: boolean): Promise<boolean> {
    const patch = pinned ? { addLabelRefs: [PINNED_LABEL_NAME] } : { removeLabelRefs: [PINNED_LABEL_NAME] };
    const { assignments } = await this.labels.patchResourceLabels("session", sessionId, patch);
    return assignments.some((assignment) => assignment.labelSystemKey === PINNED_LABEL_SYSTEM_KEY);
  }

  async reorderSessions(sessionIds: string[]): Promise<string[]> {
    return (await this.labels.reorderResources(PINNED_LABEL_NAME, "session", sessionIds)).resourceRefs;
  }
}
