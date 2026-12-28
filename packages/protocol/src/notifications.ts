import type { SessionTurnRecord } from "./model/session.js";

export const NOTIFICATION_CHANNELS = ["inbox", "push", "email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];
export type NotificationChannelSettings = Record<NotificationChannel, boolean>;

export type GiftNoticeEvent = "received" | "claimed" | "delivered" | "refunded";

export type NotificationPayloads = {
  mention: { spaceTitle: string | null; sessionTitle: string | null; preview: string | null; byokProvider?: string; machine?: string };
  "turn.finished": {
    spaceTitle: string | null;
    sessionTitle: string | null;
    preview: string | null;
    status: SessionTurnRecord["status"];
    durationMs: number | null;
    stepCount: number | null;
  };
  gift: { event: GiftNoticeEvent; amountUsd: number; message: string | null };
  "input.requested": { spaceTitle: string | null; sessionTitle: string | null; title: string | null; held: boolean };
};
export type NotificationKind = keyof NotificationPayloads;

export const NOTIFICATION_DEFAULTS: Record<NotificationKind, NotificationChannelSettings> = {
  mention: { inbox: true, push: true, email: true },
  "turn.finished": { inbox: false, push: true, email: false },
  gift: { inbox: true, push: true, email: true },
  "input.requested": { inbox: true, push: true, email: false },
};
export const NOTIFICATION_KINDS = Object.keys(NOTIFICATION_DEFAULTS) as NotificationKind[];

export const isNotificationKind = (value: unknown): value is NotificationKind =>
  typeof value === "string" && Object.hasOwn(NOTIFICATION_DEFAULTS, value);
export const isNotificationChannel = (value: unknown): value is NotificationChannel =>
  typeof value === "string" && (NOTIFICATION_CHANNELS as readonly string[]).includes(value);

export type ExtendedNotificationKind = `neta.${string}`;
export type NoticeKind = NotificationKind | ExtendedNotificationKind;
export const isExtendedNotificationKind = (value: unknown): value is ExtendedNotificationKind =>
  typeof value === "string" && value.length <= 64 && /^neta(?:\.[a-z0-9_:-]+)+$/.test(value);
export const isNotificationIdentifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(value);

export const NOTIFICATION_LOCALES = ["en", "zh-CN", "zh-TW", "ja", "ko", "es", "de"] as const;
export type NotificationLocale = (typeof NOTIFICATION_LOCALES)[number];
export type LocalizedNoticeContent = Record<NotificationLocale, { title: string; body: string }>;
export type NotificationDelivery = {
  defaults: NotificationChannelSettings;
  push?: { link?: string; translations: LocalizedNoticeContent };
  email?: { url?: string; translations?: LocalizedNoticeContent };
};
export type PushAppId = "cohub" | "neta";
export type PushEnvironment = "production" | "staging";
export const isPushAppId = (value: unknown): value is PushAppId => value === "cohub" || value === "neta";

export type NotificationActor = {
  userUuid: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
};

type PayloadOf<K extends NoticeKind> = K extends NotificationKind ? NotificationPayloads[K] : Record<string, unknown>;
type NoticeOf<K extends NoticeKind> = {
  id: string;
  kind: K;
  groupKey: string;
  spaceId: string | null;
  sessionId: string | null;
  turnId: string | null;
  actors: NotificationActor[];
  payload: PayloadOf<K>;
  createdAt: string;
};
export type Notice = { [K in NotificationKind]: NoticeOf<K> }[NotificationKind];

export type AnyNotice = Notice | NoticeOf<ExtendedNotificationKind>;
export function notificationAudience(notice: AnyNotice): PushAppId | "shared" {
  if (isExtendedNotificationKind(notice.kind)) return "neta";
  if (!notice.spaceId || !notice.sessionId || notice.kind === "gift") return "cohub";
  if (notice.kind === "mention" && ("byokProvider" in notice.payload || "machine" in notice.payload)) return "cohub";
  return "shared";
}

export type InboxItem<N extends AnyNotice = Notice> = N & {
  count: number;
  revision: number;
  readAt: string | null;
  updatedAt: string;
};

export const INBOX_UNREAD_CAP = 99;

export type InboxSummary = { unread: number };

export type InboxReadTarget = { app?: PushAppId } & (
  | { ids: string[] }
  | { sessionId: string }
  | { all: true });

export type InboxListResponse<N extends AnyNotice = Notice> = {
  items: InboxItem<N>[];
  pageInfo: { hasMore: boolean; nextCursor: string | null };
};

export type NotificationScope = { scopeType?: "global" | "space" | "session"; scopeId?: string };
export type NotificationOverrides = Partial<Record<ExtendedNotificationKind, Partial<NotificationChannelSettings>>>;
export type NotificationPreferences = {
  overrides?: NotificationOverrides;
  emailUnsubscribed?: boolean;
  kinds: Record<NotificationKind, NotificationChannelSettings>;
};

export type NotificationPreferencesPatch = NotificationScope & {
  overrides?: NotificationOverrides;
  emailUnsubscribed?: boolean;
  kinds?: Partial<Record<NotificationKind, Partial<NotificationChannelSettings>>>;
};

export const PUSH_TRANSPORTS = ["webpush", "fcm", "apns"] as const;
export type PushTransport = (typeof PUSH_TRANSPORTS)[number];
export const isPushTransport = (value: unknown): value is PushTransport =>
  typeof value === "string" && (PUSH_TRANSPORTS as readonly string[]).includes(value);

export type PushTargetScope = {
  app?: PushAppId;
  environment?: PushEnvironment;
  firebaseProjectId?: string;
};
export type PushTargetRegistration = {
  ok: true;
  bindingVersion: number;
  expiresAt: string | null;
  app?: PushAppId;
  environment?: PushEnvironment | null;
  firebaseProjectId?: string | null;
};
export type PushTargetRemoval = PushTargetScope & { bindingVersion?: number };
export type PushTargetInput = PushTargetScope & {
  expectedBindingVersion?: number;
  deviceId: string;
  transport: PushTransport;
  token: string;
  keys?: { p256dh: string; auth: string };
  locale?: string | null;
};

export type NotificationConfig = {
  email: boolean;
  push: { webpush: { publicKey: string } | null; fcm: boolean; apns: boolean };
};

export type NotificationPushMessage = {
  id: string;
  subject: string | null;
  title: string;
  body: string;
  path: string;
  tag: string;
  unread: number;
};

export const notificationPath = (notice: Pick<Notice, "spaceId" | "sessionId" | "payload">) =>
  "amountUsd" in notice.payload
    ? notice.payload.event === "received" ? "/settings/billing" : "/settings/billing?tab=gifts"
    : "byokProvider" in notice.payload && notice.payload.byokProvider
    ? "/settings/byok"
    : "machine" in notice.payload && notice.payload.machine
    ? "/machines"
    : notice.spaceId && notice.sessionId
      ? `/spaces/${notice.spaceId}/sessions/${notice.sessionId}`
      : notice.spaceId
        ? `/spaces/${notice.spaceId}`
        : "/inbox";

export const notificationTag = (notice: Pick<Notice, "groupKey">) => `notification:${notice.groupKey}`;

export const USER_MENTION_URI_PREFIX = "cohub://users/";
export const mentionLabel = (label: string, fallback: string) =>
  label.replace(/[[\]\\]/g, "").replace(/\s+/g, " ").trim() || fallback;
export const buildUserMentionMarkdown = (input: { userUuid: string; label: string }) =>
  `@[${mentionLabel(input.label, "user")}](${USER_MENTION_URI_PREFIX}${input.userUuid})`;

export const NOTIFICATION_TURN_JOB = "notifications.turn";
export type NotificationTurnJobData = {
  turnId: string;
  event: "written" | "settled";
  trace?: Record<string, unknown>;
};
export const NOTIFICATION_PUSH_JOB = "notifications.push";
export type NotificationPushJobData = {
  recipientId: string;
  notice: AnyNotice;
  delivery?: NotificationDelivery;
  notificationId?: string;
  deadline?: string;
  targetVersions?: Record<string, number>;
  revision: number | null;
  targetIds?: string[];
  attempt?: number;
};
export const NOTIFICATION_SEND_JOB = "notifications.send";
export type NotificationSendItem = {
  [K in NoticeKind]: {
    recipientId: string;
    deadline?: string;
    kind: K;
    groupKey: string;
    spaceId?: string | null;
    sessionId?: string | null;
    turnId?: string | null;
    actorId?: string | null;
    payload: PayloadOf<K>;
  } & (K extends ExtendedNotificationKind ? { delivery: NotificationDelivery } : { delivery?: never });
}[NoticeKind];
export type NotificationSendRequest = {
  idempotencyKey: string;
  items: Extract<NotificationSendItem, { kind: ExtendedNotificationKind }>[];
};
export type NotificationSendJobData = { items: NotificationSendItem[]; receiptKey?: string };
export const NOTIFICATION_EMAIL_JOB = "notifications.email";
export type NotificationEmailJobData = { userId: string };
export type NotificationEmailEntry = { id: string; notice: AnyNotice; inbox: boolean; revision?: number; delivery?: NotificationDelivery; deadline?: string };

export const visibleDevicesKey = (userId: string) => `notifications:visible-devices:${userId}`;
export const VISIBLE_DEVICE_TTL_MS = 60_000;
export const visibleDeviceIds = (entries: Record<string, string>, now = Date.now()) =>
  new Set(Object.entries(entries).flatMap(([field, expiresAt]) =>
    Number(expiresAt) > now ? [field.slice(0, field.lastIndexOf(":"))] : []));

export function isWebPushEndpoint(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return url.protocol === "https:" && !url.port && (
    host === "fcm.googleapis.com" ||
    host === "web.push.apple.com" ||
    host.endsWith(".push.apple.com") ||
    host.endsWith(".push.services.mozilla.com") ||
    host.endsWith(".notify.windows.com")
  );
}
