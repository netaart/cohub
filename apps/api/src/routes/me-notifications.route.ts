import { Hono, type Context } from "hono";
import {
  BindingConflict, notificationScopeSchema, PreferenceLimitError,
  InvalidInboxCursorError,
  listInboxItems,
  parseInboxReadTarget,
  parseNotificationPreferencesPatch,
  readInboxSummary,
  readNotificationPreferences,
  registerPushTarget,
  toInboxItems,
  unregisterPushTarget,
  updateNotificationPreferences,
} from "@cohub/core/notifications";
import { isPushAppId, type AnyNotice, type NotificationScope, isPushTransport, isWebPushEndpoint, type InboxListResponse, type PushAppId, type PushEnvironment, type PushTargetInput } from "@cohub/protocol";
import { netaProjectEnvironment, readPushConfig } from "@cohub/infra/notifications";
import { hasPermission } from "../permissions.js";
import { spaceSessions, userProfiles } from "@cohub/db";
import { eq } from "drizzle-orm";
import { config } from "../config.js";
import { db } from "../db/index.js";
import type { AuthUser, RequestPrincipal } from "../lib/middleware.js";
import { notifier } from "../notifications.js";

const router = new Hono();
const PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NETA_PROJECTS: Record<PushEnvironment, string> = {
  production: "netaart-f07b7",
  staging: "neta-studio-staging",
};

function isNetaUser(user: AuthUser) {
  return Boolean(
    user.clientId && (
      config.netaFcmClients.production.includes(user.clientId) ||
      config.netaFcmClients.staging.includes(user.clientId)
    ),
  );
}

function defaultAppFor(user: AuthUser): PushAppId {
  return isNetaUser(user) ? "neta" : "cohub";
}

function owner(c: Context): AuthUser | Response {
  const principal = c.get("principal") as RequestPrincipal | null | undefined;
  if (principal?.type === "user") return principal.user;
  return principal ? c.json({ message: "forbidden" }, 403) : c.json({ message: "unauthorized" }, 401);
}

router.get("/inbox", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const app = c.req.query("app") ?? defaultAppFor(user);
  if (!isPushAppId(app)) return c.json({ message: "Invalid app" }, 400);
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? PAGE_SIZE) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  try {
    const page = await listInboxItems(db, user.uuid, { app, unread: c.req.query("unread") === "true", cursor: c.req.query("cursor") ?? null, limit });
    const response: InboxListResponse<AnyNotice> = {
      items: await toInboxItems(db, page.items),
      pageInfo: { hasMore: page.hasMore, nextCursor: page.nextCursor },
    };
    return c.json(response);
  } catch (error) {
    if (error instanceof InvalidInboxCursorError) return c.json({ message: error.message }, 400);
    throw error;
  }
});

router.get("/inbox/summary", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const app = c.req.query("app") ?? defaultAppFor(user);
  if (!isPushAppId(app)) return c.json({ message: "Invalid app" }, 400);
  return c.json(await readInboxSummary(db, user.uuid, app));
});

router.post("/inbox/read", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const target = parseInboxReadTarget(await c.req.json().catch(() => null));
  if (!target) return c.json({ message: "body must set exactly one of: ids, sessionId, all" }, 400);
  const app = c.req.query("app") ?? target.app ?? defaultAppFor(user);
  if (!isPushAppId(app) || (target.app && target.app !== app)) return c.json({ message: "Invalid app" }, 400);
  return c.json(await notifier.markRead(user.uuid, { ...target, app }));
});

async function canReadScope(user: AuthUser, { scopeType, scopeId }: NotificationScope) {
  if (!scopeId) return true;
  if (scopeType === "space") return hasPermission(user, "space.view", { spaceId: scopeId });
  const [session] = await db.select({ spaceId: spaceSessions.spaceId }).from(spaceSessions).where(eq(spaceSessions.id, scopeId));
  return session && hasPermission(user, "session.view", { spaceId: session.spaceId, sessionId: scopeId });
}

router.get("/notification-preferences", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const scope = notificationScopeSchema.safeParse(c.req.query()).data;
  if (!scope) return c.json({ message: "Invalid scope" }, 400);
  if (!await canReadScope(user, scope)) return c.json({ message: "Forbidden" }, 403);
  return c.json(await readNotificationPreferences(db, user.uuid, scope));
});

router.patch("/notification-preferences", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const patch = parseNotificationPreferencesPatch(await c.req.json().catch(() => null));
  if (!patch) return c.json({ message: "Invalid notification preferences" }, 400);
  if (!await canReadScope(user, patch)) return c.json({ message: "Forbidden" }, 403);
  try {
    return c.json(await updateNotificationPreferences(db, user.uuid, patch));
  } catch (error) {
    if (error instanceof PreferenceLimitError) return c.json({ message: error.message }, 400);
    throw error;
  }
});

let cachedProjects: { key: string; set: Set<string> } | null = null;
function configuredNetaProjects() {
  const key = `${process.env.NETA_FCM_SERVICE_ACCOUNT ?? ""}\0${process.env.NETA_FCM_SERVICE_ACCOUNTS ?? ""}`;
  if (cachedProjects?.key !== key) {
    cachedProjects = { key, set: new Set(readPushConfig().netaAccounts?.map(account => account.project_id)) };
  }
  return cachedProjects.set;
}

const validVersion = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

function validOrigin(environment: PushEnvironment, origin?: string) {
  if (!origin) return true;
  return environment === "production"
    ? origin === "https://neta.art"
    : /^https:\/\/(?:(?:pre|lab|dev|dev-2)-studio|[a-z0-9-]+\.preview-studio)\.neta\.art$/.test(origin);
}

function resolvePushScope(
  user: AuthUser,
  input: { app?: unknown; firebaseProjectId?: unknown; environment?: unknown },
  origin?: string,
): { app: PushAppId; environment?: PushEnvironment; firebaseProjectId?: string } | null {
  const netaUser = isNetaUser(user);
  const requestedApp = input.app ?? (netaUser ? "neta" : "cohub");
  if (!isPushAppId(requestedApp)) return null;
  if (!netaUser) {
    if (requestedApp !== "cohub" || input.firebaseProjectId !== undefined || input.environment !== undefined) return null;
    return { app: "cohub" };
  }
  if (requestedApp !== "neta") return null;
  const projects = configuredNetaProjects();
  const candidates = (["production", "staging"] as const).filter(env =>
    Boolean(user.clientId && config.netaFcmClients[env].includes(user.clientId)) &&
    projects.has(NETA_PROJECTS[env]) &&
    validOrigin(env, origin),
  );
  const environment = input.environment === undefined
    ? (candidates.length === 1 ? candidates[0] : undefined)
    : candidates.find(env => env === input.environment);
  if (!environment) return null;
  const firebaseProjectId = NETA_PROJECTS[environment];
  if (input.firebaseProjectId !== undefined && (
    typeof input.firebaseProjectId !== "string" ||
    input.firebaseProjectId !== firebaseProjectId ||
    netaProjectEnvironment(input.firebaseProjectId) !== environment
  )) return null;
  return { app: "neta", environment, firebaseProjectId };
}

function parsePushTarget(user: AuthUser, value: unknown, origin?: string): PushTargetInput | null {
  const body = value as Partial<PushTargetInput> | null;
  if (!body || typeof body.deviceId !== "string" || !DEVICE_ID.test(body.deviceId)) return null;
  if (!isPushTransport(body.transport) || typeof body.token !== "string" || !body.token.trim() || body.token.length > 4_096 || body.token.includes("\0")) return null;
  if (body.locale != null && (typeof body.locale !== "string" || !LOCALE.test(body.locale) || body.locale.length > 16)) return null;
  const { expectedBindingVersion } = body;
  if (expectedBindingVersion !== undefined && !validVersion(expectedBindingVersion)) return null;
  const scope = resolvePushScope(user, body, origin);
  if (!scope) return null;
  if (scope.app === "neta" && body.transport !== "fcm") return null;
  const target = { ...scope, expectedBindingVersion, deviceId: body.deviceId, transport: body.transport, token: body.token, locale: body.locale ?? null };
  if (body.transport !== "webpush") return target;
  const keys = body.keys;
  if (!isWebPushEndpoint(body.token) || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return null;
  return { ...target, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

router.put("/push-targets", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const target = parsePushTarget(user, await c.req.json().catch(() => null), c.req.header("Origin"));
  if (!target) return c.json({ message: "invalid push target" }, 400);
  try {
    return c.json(await registerPushTarget(db, user.uuid, target));
  } catch (error) {
    if (error instanceof BindingConflict) return c.json({ message: "Push binding conflict" }, 409);
    // Database errors can include the registration token in query parameters.
    return c.json({ message: "Push registration unavailable" }, 503);
  }
});

router.delete("/push-targets/:deviceId", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const deviceId = c.req.param("deviceId");
  if (!DEVICE_ID.test(deviceId)) return c.json({ message: "invalid deviceId" }, 400);
  const { app, firebaseProjectId, environment, bindingVersion: raw } = c.req.query();
  const bindingVersion = raw === undefined ? undefined : Number(raw);
  const scope = resolvePushScope(user, { app, firebaseProjectId, environment }, c.req.header("Origin"));
  if (!scope || (raw !== undefined && (!/^\d+$/.test(raw) || !validVersion(bindingVersion))) ||
      (scope.app === "neta" && !bindingVersion)) return c.json({ message: "Invalid binding scope" }, 400);
  await unregisterPushTarget(db, user.uuid, deviceId, { ...scope, bindingVersion });
  return c.json({ ok: true });
});

router.put("/locale", async (c) => {
  const user = owner(c);
  if (user instanceof Response) return user;
  const body = await c.req.json<{ locale?: unknown }>().catch(() => null);
  if (typeof body?.locale !== "string" || !LOCALE.test(body.locale) || body.locale.length > 16) return c.json({ message: "invalid locale" }, 400);
  await db.update(userProfiles).set({ locale: body.locale }).where(eq(userProfiles.userUuid, user.uuid));
  return c.json({ ok: true });
});

export default router;
