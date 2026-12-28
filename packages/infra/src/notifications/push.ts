import { createSign } from "node:crypto";
import webpush from "web-push";
import { isNotificationIdentifier, isWebPushEndpoint, type PushAppId, type PushEnvironment, type NotificationPushMessage, type PushTransport } from "@cohub/protocol";

export type PushTarget = {
  app?: PushAppId;
  environment?: PushEnvironment | null;
  firebaseProjectId?: string | null;
  transport: PushTransport;
  token: string;
  keys: { p256dh: string; auth: string } | null;
};

export type PushResult = "ok" | "gone" | "retry" | "error";

export type PushSender = (target: PushTarget, message: NotificationPushMessage & { type?: string; deadline?: string }, active?: () => Promise<boolean>) => Promise<PushResult>;

export type PushConfig = {
  webPush?: { publicKey: string; privateKey: string; subject: string } | null;
  netaAccounts?: ServiceAccount[];
  fcmServiceAccount?: string | null;
};

const PUSH_TTL_SECONDS = 24 * 3600;
const REQUEST_TIMEOUT_MS = 10_000;

function createWebPushSender(config: NonNullable<PushConfig["webPush"]>): PushSender {
  const vapidDetails = { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey };
  return async (target, message) => {
    if (!target.keys || !isWebPushEndpoint(target.token)) return "gone";
    try {
      await webpush.sendNotification(
        { endpoint: target.token, keys: target.keys },
        JSON.stringify(message),
        { vapidDetails, timeout: REQUEST_TIMEOUT_MS, TTL: PUSH_TTL_SECONDS, urgency: "high", topic: message.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(-32) },
      );
      return "ok";
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return "gone";
      if (status && status >= 400 && status < 500 && status !== 429) return "error";
      return "retry";
    }
  };
}

type ServiceAccount = { project_id: string; client_email: string; private_key: string };

function parseAccounts(raw: string): ServiceAccount[] {
  try {
    const decoded = JSON.parse(/^[{[]/.test(raw.trim()) ? raw : Buffer.from(raw, "base64").toString("utf8"));
    const accounts = Array.isArray(decoded) ? decoded : [decoded];
    for (const account of accounts) {
      if (typeof account.project_id !== "string" || !/^[a-z][a-z0-9-]{0,127}$/.test(account.project_id) ||
          !account.client_email || !account.private_key) throw new Error();
    }
    return accounts;
  } catch {
    throw new Error("Invalid FCM service account configuration");
  }
}

export function netaProjectEnvironment(project: string): PushEnvironment | undefined {
  if (project === "netaart-f07b7") return "production";
  if (project === "neta-studio-staging") return "staging";
  return undefined;
}

export function netaFcmMessage(token: string, message: Omit<Parameters<PushSender>[1], "tag"> & { tag?: string }, now = Date.now()) {
  const { id, type, tag, title, body, path, deadline } = message;
  if (!isNotificationIdentifier(id) || !isNotificationIdentifier(type) ||
      (tag !== undefined && !isNotificationIdentifier(tag)) || !deadline) return null;
  const expiration = Math.floor(Date.parse(deadline) / 1000);
  const ttl = expiration - Math.floor(now / 1000);
  if (!(ttl > 0)) return null;
  const collapse = tag ?? id;
  return {
    token,
    notification: { title, body },
    data: { schema_version: "1", notification_id: id, type, ...(tag ? { tag } : {}), ...(path ? { link: path } : {}) },
    android: { priority: "HIGH", ttl: `${ttl}s`, notification: { channel_id: "neta_general", tag: collapse } },
    apns: {
      headers: { "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(expiration), "apns-collapse-id": collapse },
      payload: { aps: { sound: "default" } },
    },
  };
}

function createFcmSender(account: ServiceAccount, app: PushAppId): PushSender {
  let token: { value: string; expiresAt: number } | null = null;

  const accessToken = async () => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key, "base64url");
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    });
    if (!response.ok) throw new Error(`FCM token exchange failed (${response.status})`);
    const body = await response.json() as { access_token: string; expires_in: number };
    token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return token.value;
  };

  const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  return async (target, message, active) => {
    if ((target.app ?? "cohub") !== app || target.transport !== "fcm" ||
        (target.firebaseProjectId != null && target.firebaseProjectId !== account.project_id)) return "error";
    if (app === "neta" && (target.firebaseProjectId !== account.project_id ||
        !target.environment || target.environment !== netaProjectEnvironment(account.project_id) ||
        !netaFcmMessage(target.token, message))) return "error";
    const refreshing = !token || token.expiresAt <= Date.now() + 60_000;
    const bearer = await accessToken();
    if (refreshing && active && !await active()) return "error";
    const payload = app === "neta" ? netaFcmMessage(target.token, message) : {
      token: target.token,
      data: { id: message.id, subject: message.subject ?? "", title: message.title, body: message.body, path: message.path, tag: message.tag, unread: String(message.unread) },
      android: { priority: "high", ttl: `${PUSH_TTL_SECONDS}s` },
    };
    if (!payload) return "error";
    const response = await fetch(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: payload }),
    });
    if (response.ok) return "ok";
    if (response.status === 404) return "gone";
    if (response.status === 400) {
      const detail = await response.text().catch(() => "");
      return /UNREGISTERED|not a valid FCM registration token/.test(detail) ? "gone" : "error";
    }
    if (response.status === 401) {
      token = null;
      return "retry";
    }
    return response.status === 429 || response.status >= 500 ? "retry" : "error";
  };
}

export type PushSenders = Partial<Record<PushTransport, PushSender>> & { neta?: Map<string, PushSender> };

export function createPushSenders(config: PushConfig): PushSenders {
  const neta = new Map<string, PushSender>();
  for (const account of config.netaAccounts ?? []) {
    if (!netaProjectEnvironment(account.project_id) || neta.has(account.project_id)) throw new Error("Invalid Neta FCM project");
    neta.set(account.project_id, createFcmSender(account, "neta"));
  }
  const [cohub] = config.fcmServiceAccount ? parseAccounts(config.fcmServiceAccount) : [];
  if (cohub && netaProjectEnvironment(cohub.project_id)) throw new Error("Invalid Cohub FCM project");
  return {
    ...(config.webPush ? { webpush: createWebPushSender(config.webPush) } : {}),
    ...(cohub ? { fcm: createFcmSender(cohub, "cohub") } : {}),
    neta,
  };
}

export function readPushConfig(env: NodeJS.ProcessEnv = process.env): PushConfig {
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  return {
    webPush: publicKey && privateKey
      ? { publicKey, privateKey, subject: env.WEB_PUSH_SUBJECT?.trim() || "mailto:notifications@cohub.live" }
      : null,
    netaAccounts: [env.NETA_FCM_SERVICE_ACCOUNT, env.NETA_FCM_SERVICE_ACCOUNTS].flatMap(raw => raw?.trim() ? parseAccounts(raw) : []),
    fcmServiceAccount: env.FCM_SERVICE_ACCOUNT?.trim() || null,
  };
}
