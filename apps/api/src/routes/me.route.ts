import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { personalContributions } from "../contributions.js";
import metadataRouter from "./user-metadata.route.js";
import { Hono } from "hono";
import { and, desc, eq, gte, isNull, lt, sql, type SQL } from "drizzle-orm";
import * as schema from "@cohub/db";
import { db } from "../db/index.js";
import { listUserSystemLabelResourceRefs, parseSessionArchiveFilter, PINNED_LABEL_SYSTEM_KEY } from "@cohub/core/labels";
import type { SessionArchiveFilter } from "@cohub/protocol/model";
import { config } from "../config.js";
import { requireValidId, useAuth, useAccountPrincipal, authzDenied, getExecutionPrincipal } from "../lib/middleware.js";
import { revokeAppBrowserSessions } from "../lib/app-browser-epoch.js";
import { ensureCurrentUserProfile, resolveCurrentUserEmail, updateCurrentUserProfile, LogtoUserRequiredError, UsernameChangeTooSoonError, UsernameClearError, UsernameConflictError, UsernameReservedError, validateUsername } from "../user-profiles.js";
import {
  filterSessionsByPermission,
  getSpaceMemberRole,
  hasPermission,
  asAccountIdentity,
} from "../permissions.js";
import { redactCrossSpaceSessionForks } from "../session-fork-visibility.js";
import { listSessionForksForSessions } from "../session-forks.js";
import { pickSessionsPreservingOrder } from "../session-list.js";
import {
  attachSpaceSummaries,
  encodeSessionListCursor,
  hydrateSessionParticipantProfiles,
  InvalidSessionListCursorError,
  InvalidSessionFilterError,
  listSessionsByIds,
  listUserSessions,
  parseSessionAttributionFilter,
  type SessionAttributionFilter,
} from "../space-sessions.js";
import {
  aggregateUsage,
  aggregateUserModelRankings,
  InvalidUsageRangeError,
  resolveUserUsageRange,
  loadUsageRows,
  type GenerationUsageRow,
  type UsageRow,
} from "../usage-aggregation.js";
import { createLogger } from "@cohub/infra/logging";
import { getReferralDashboard, rotateReferralCode } from "../referrals.js";
import type { UsageAttributionRanking } from "@cohub/protocol/model-usage";
import { appTitle, loadAttributionRankings } from "../usage-attributions.js";

const logger = createLogger({ serviceName: "cohub-api" });

const USER_RULES_FILE_NAME = "AGENTS.md";
const USER_RULES_SANDBOX_PATH = "/configs/user/AGENTS.md";

const router = new Hono();
router.route("/metadata", metadataRouter);

function getUserRulesPath(userId: string) {
  return join(config.platformConfigRoot, "users", userId, USER_RULES_FILE_NAME);
}

function assertValidUserId(userId: string) {
  if (!requireValidId(userId)) {
    throw new Error("invalid user id");
  }
}

function getErrorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

async function readUserRules(userId: string) {
  assertValidUserId(userId);
  const path = getUserRulesPath(userId);
  try {
    const [content, fileStat] = await Promise.all([
      readFile(path, "utf-8"),
      stat(path),
    ]);
    return {
      content,
      updatedAt: fileStat.mtime.toISOString(),
      source: "home-space" as const,
      path: USER_RULES_SANDBOX_PATH,
    };
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") {
      return {
        content: "",
        updatedAt: null,
        source: "home-space" as const,
        path: USER_RULES_SANDBOX_PATH,
      };
    }
    throw error;
  }
}

router.get("/", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const profile = await ensureCurrentUserProfile(user);
  const email = await resolveCurrentUserEmail(user);
  return c.json({ uuid: user.uuid, profile, email });
});

router.patch("/profile", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const body = await c.req.json<{ displayName?: unknown; avatarUrl?: unknown; username?: unknown }>().catch(() => ({} as { displayName?: unknown; avatarUrl?: unknown; username?: unknown }));
  const input: { displayName?: string; avatarUrl?: string | null; username?: string | null } = {};

  if (body.displayName !== undefined) {
    if (typeof body.displayName !== "string") return c.json({ message: "displayName must be a string" }, 400);
    const displayName = body.displayName.replace(/\s+/g, " ").trim();
    if (displayName.length < 1 || displayName.length > 120) {
      return c.json({ message: "displayName must be 1-120 characters" }, 400);
    }
    input.displayName = displayName;
  }

  if (body.avatarUrl !== undefined) {
    if (body.avatarUrl === null || body.avatarUrl === "") {
      input.avatarUrl = null;
    } else if (typeof body.avatarUrl === "string") {
      const avatarUrl = body.avatarUrl.trim();
      try {
        const url = new URL(avatarUrl);
        if (url.protocol !== "https:") return c.json({ message: "avatarUrl must be an https URL" }, 400);
      } catch {
        return c.json({ message: "avatarUrl must be a valid URL" }, 400);
      }
      input.avatarUrl = avatarUrl;
    } else {
      return c.json({ message: "avatarUrl must be a string or null" }, 400);
    }
  }

  if (body.username !== undefined) {
    if (body.username === null || body.username === "") {
      input.username = null;
    } else if (typeof body.username === "string") {
      const { username, error } = validateUsername(body.username);
      if (error) return c.json({ message: error }, 400);
      input.username = username;
    } else {
      return c.json({ message: "username must be a string or null" }, 400);
    }
  }
  if (input.displayName === undefined && input.avatarUrl === undefined && input.username === undefined) {
    return c.json({ message: "displayName, avatarUrl, or username is required" }, 400);
  }

  try {
    const profile = await updateCurrentUserProfile(user, input);
    return c.json({ profile });
  } catch (error) {
    if (error instanceof UsernameConflictError) {
      return c.json({ message: error.message }, 409);
    }
    if (error instanceof UsernameChangeTooSoonError) {
      return c.json({
        code: "username_change_too_soon",
        field: "username",
        message: error.message,
        nextAllowedAt: error.nextAllowedAt.toISOString(),
      }, 429);
    }
    if (error instanceof UsernameClearError) {
      return c.json({ message: error.message }, 400);
    }
    if (error instanceof UsernameReservedError) {
      return c.json({
        code: "public_identifier_reserved",
        field: "username",
        message: error.message,
      }, 400);
    }
    if (error instanceof LogtoUserRequiredError) {
      return c.json({ message: error.message }, 403);
    }
    throw error;
  }
});

router.get("/referrals", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  return c.json(await getReferralDashboard(user.uuid));
});

router.post("/referrals/code/rotate", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  const code = await rotateReferralCode(user.uuid);
  return c.json({ code: code.code });
});

router.delete("/app-browser-sessions", async (c) => {
  const user = useAccountPrincipal(c);
  if (user instanceof Response) return user;
  if (getExecutionPrincipal(c)) return c.json({ message: "account sign-in required" }, 403);
  await revokeAppBrowserSessions(user.uuid);
  return c.body(null, 204);
});

router.get("/rules", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  try {
    return c.json(await readUserRules(user.uuid));
  } catch {
    return c.json({ message: "failed to load user rules" }, 500);
  }
});

type AccountIdentity = NonNullable<ReturnType<typeof asAccountIdentity>>;
type UserSessionRow = Awaited<ReturnType<typeof listUserSessions>>["sessions"][number];

function createSessionVisibility(identity: AccountIdentity) {
  const memberViewBySpace = new Map<string, boolean>();

  const canViewAllInSpace = async (spaceId: string) => {
    const cached = memberViewBySpace.get(spaceId);
    if (cached !== undefined) return cached;
    const isMember = (await getSpaceMemberRole(spaceId, identity.uuid)) !== null;
    const allowed = isMember
      ? await hasPermission(identity, "session.view", { spaceId })
      : false;
    memberViewBySpace.set(spaceId, allowed);
    return allowed;
  };

  return {
    async filter(sessions: UserSessionRow[]) {
      const bySpace = new Map<string, UserSessionRow[]>();
      for (const session of sessions) {
        const list = bySpace.get(session.spaceId) ?? [];
        list.push(session);
        bySpace.set(session.spaceId, list);
      }
      const visibleIds = new Set<string>();
      for (const [spaceId, rows] of bySpace) {
        if (await canViewAllInSpace(spaceId)) {
          for (const session of rows) visibleIds.add(session.id);
          continue;
        }
        const filtered = await filterSessionsByPermission(identity, "session.view", spaceId, rows);
        for (const session of filtered) visibleIds.add(session.id);
      }
      return pickSessionsPreservingOrder(sessions, visibleIds);
    },
    fullViewSpaceIds() {
      return new Set([...memberViewBySpace].filter(([, allowed]) => allowed).map(([spaceId]) => spaceId));
    },
  };
}

/**
 * Cross-space recent sessions for the account identity.
 * Gate: `user.session.list`. Visibility: viewer's own membership / access policy
 * (not work-scoped session.view). Over-fetches after filtering for pagination.
 */
async function listVisibleUserSessions(
  user: { uuid: string },
  options: { limit: number; cursor: string | null; attribution: SessionAttributionFilter | null; archive: SessionArchiveFilter },
) {
  const identity = asAccountIdentity(user);
  if (!identity) {
    return { sessions: [], fullViewSpaceIds: new Set<string>(), pageInfo: { hasMore: false, nextCursor: null } };
  }

  const limit = options.limit;
  const visibility = createSessionVisibility(identity);
  const visible: UserSessionRow[] = [];
  let cursor = options.cursor;
  let hasMore = true;
  let guard = 0;

  while (visible.length < limit && hasMore && guard < 8) {
    guard += 1;
    const batchLimit = Math.min(100, Math.max(limit * 2, limit - visible.length + 4));
    const batch = await listUserSessions(identity.uuid, { limit: batchLimit, cursor, attribution: options.attribution, archive: options.archive });
    hasMore = Boolean(batch.pageInfo.hasMore);
    cursor = batch.pageInfo.nextCursor;

    if (batch.sessions.length === 0) break;
    visible.push(...await visibility.filter(batch.sessions));

    if (!hasMore) break;
  }

  const sessions = visible.slice(0, limit);
  // Prefer the last returned visible row so the client continues past filtered gaps.
  // If we still have more raw pages but returned nothing visible, advance with the raw cursor.
  const lastVisible = sessions.at(-1);
  const nextCursor = sessions.length === 0
    ? (hasMore ? cursor : null)
    : (visible.length > limit || hasMore
      ? encodeSessionListCursor(lastVisible)
      : null);

  return {
    sessions,
    fullViewSpaceIds: visibility.fullViewSpaceIds(),
    pageInfo: {
      hasMore: Boolean(nextCursor),
      nextCursor,
    },
  };
}

async function listPinnedUserSessions(identity: AccountIdentity) {
  const refs = await listUserSystemLabelResourceRefs(db, identity.uuid, PINNED_LABEL_SYSTEM_KEY, "session");
  const rows = await listSessionsByIds(refs.filter((ref) => requireValidId(ref)));
  return createSessionVisibility(identity).filter(rows);
}

router.get("/sessions/pinned", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  if (!(await hasPermission(user, "user.session.list", { spaceId: "" }))) return authzDenied(c);
  const identity = asAccountIdentity(user);
  try {
    const sessions = identity ? await listPinnedUserSessions(identity) : [];
    return c.json({ sessions: await hydrateSessionParticipantProfiles(sessions).then(attachSpaceSummaries) });
  } catch (error) {
    logger.error("[me/sessions/pinned] query failed", error);
    return c.json({ message: "failed to load pinned sessions" }, 500);
  }
});

router.get("/sessions", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  if (!(await hasPermission(user, "user.session.list", { spaceId: "" }))) return authzDenied(c);

  const limitParam = Number(c.req.query("limit") ?? 20);
  const limit = Number.isFinite(limitParam) ? limitParam : 20;
  const cursor = c.req.query("cursor") ?? null;
  const includeForks = c.req.query("includeForks") === "1" || c.req.query("includeForks") === "true";
  let attribution: SessionAttributionFilter | null;
  try {
    attribution = parseSessionAttributionFilter({ source: c.req.query("source"), initiator: c.req.query("initiator") });
  } catch (error) {
    if (error instanceof InvalidSessionFilterError) {
      return c.json({ message: error.message, param: error.param, unknownKeys: error.unknownKeys }, 400);
    }
    throw error;
  }
  const archive = parseSessionArchiveFilter(c.req.query("archived"));
  if (!archive) return c.json({ message: "archived must be one of: exclude, only, include" }, 400);
  try {
    const { sessions, fullViewSpaceIds, pageInfo } = await listVisibleUserSessions(user, { limit, cursor, attribution, archive });
    const visibleSessionIds = sessions.map((session) => session.id);
    const [withSpaces, forks] = await Promise.all([
      hydrateSessionParticipantProfiles(sessions).then(attachSpaceSummaries),
      includeForks
        ? listSessionForksForSessions(visibleSessionIds)
          .then((rows) => redactCrossSpaceSessionForks(rows, { fullViewSpaceIds, visibleSessionIds }))
          .catch((error) => {
            logger.warn("[me/sessions] fork lookup failed", { error });
            return undefined;
          })
        : undefined,
    ]);
    return c.json({ sessions: withSpaces, ...(forks ? { forks } : {}), pageInfo });
  } catch (error) {
    if (error instanceof InvalidSessionListCursorError) {
      return c.json({ message: "invalid cursor" }, 400);
    }
    logger.error("[me/sessions] query failed", error);
    return c.json({ message: "failed to load sessions" }, 500);
  }
});

function finiteNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

async function loadUserWorkRankings(userId: string, startDate: Date, endDate: Date) {
  const rows = await db
    .select({
      appId: schema.apps.id,
      spaceId: schema.apps.spaceId,
      spaceName: schema.spaces.name,
      slug: schema.apps.slug,
      status: schema.apps.status,
      meta: schema.apps.meta,
      viewCount: sql<number>`sum(${schema.appViewStatsHourly.viewCount})`,
    })
    .from(schema.apps)
    .innerJoin(schema.spaces, eq(schema.spaces.id, schema.apps.spaceId))
    .innerJoin(schema.appViewStatsHourly, eq(schema.appViewStatsHourly.appId, schema.apps.id))
    .where(and(
      isNull(schema.spaces.suspendedAt),
      eq(schema.apps.userUuid, userId),
      gte(schema.appViewStatsHourly.bucketStartAt, startDate),
      lt(schema.appViewStatsHourly.bucketStartAt, endDate),
    ))
    .groupBy(
      schema.apps.id,
      schema.apps.spaceId,
      schema.spaces.name,
      schema.apps.slug,
      schema.apps.status,
      schema.apps.meta,
    )
    .orderBy(desc(sql`sum(${schema.appViewStatsHourly.viewCount})`))
    .limit(5);

  return rows.map((row) => ({
    appId: row.appId,
    spaceId: row.spaceId,
    spaceName: row.spaceName,
    slug: row.slug,
    title: appTitle(row.meta, row.slug),
    status: row.status,
    viewCount: finiteNumber(row.viewCount),
  }));
}

router.get("/contributions", personalContributions);

router.get("/activity", async (c) => {
  const user = useAuth(c);
  if (user instanceof Response) return user;
  if (!(await hasPermission(user, "user.usage.read", { spaceId: "" }))) return authzDenied(c);
  const identity = asAccountIdentity(user);
  if (!identity) return authzDenied(c);

  let activityRange: ReturnType<typeof resolveUserUsageRange>;
  try {
    activityRange = resolveUserUsageRange({
      days: c.req.query("days"),
      from: c.req.query("from"),
      to: c.req.query("to"),
    });
  } catch (error) {
    if (error instanceof InvalidUsageRangeError) return c.json({ message: error.message }, 400);
    throw error;
  }
  const { startDate, endDate, days, range } = activityRange;

  let rows: UsageRow[];
  let generationRows: GenerationUsageRow[];
  let workRankings: Awaited<ReturnType<typeof loadUserWorkRankings>>;
  let attributions: UsageAttributionRanking[];
  try {
    const usage = schema.modelUsageStatsHourly;
    const own = and(eq(usage.userId, identity.uuid), gte(usage.bucketStartAt, startDate), lt(usage.bucketStartAt, endDate)) as SQL;
    [{ rows, generationRows }, workRankings, attributions] = await Promise.all([
      loadUsageRows(db, own),
      loadUserWorkRankings(identity.uuid, startDate, endDate),
      loadAttributionRankings(db, own, "personal"),
    ]);
  } catch (error) {
    logger.error("[me/activity] DB query failed", error);
    return c.json({ message: "failed to load activity data" }, 500);
  }

  const rankings = { ...aggregateUserModelRankings(rows, generationRows), apps: workRankings, attributions };
  return c.json({ ...aggregateUsage(rows, generationRows), days, range, rankings });
});

export default router;
