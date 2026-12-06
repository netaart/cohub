import { Hono } from "hono";
import { eq, and, gte, lte, type SQL } from "drizzle-orm";
import { db } from "../../db/index.js";
import * as schema from "@cohub/db";
import { getOptionalAuth, requireValidId, authzDenied } from "../../lib/middleware.js";
import { canViewSpaceCost, hasMemberPermission } from "../../permissions.js";
import { createLogger } from "@cohub/infra/logging";
import {
  aggregateUsage,
  buildUsageDateRange,
  loadUsageRows,
  resolveUsageDays,
  stripUsageCost,
  type GenerationUsageRow,
  type UsageRow,
} from "../../usage-aggregation.js";

const logger = createLogger({ serviceName: "cohub-api" });
const router = new Hono();

/**
 * GET /api/spaces/:spaceId/usage?days=N
 * Returns hourly token + multimodal generation usage stats for a space.
 */
router.get("/", async (c) => {
  const user = getOptionalAuth(c);
  const spaceId = c.req.param("id");
  if (!spaceId || !requireValidId(spaceId)) return c.json({ message: "space not found" }, 404);
  if (!(await hasMemberPermission(user, "space.view", spaceId))) return authzDenied(c);

  const days = resolveUsageDays(c.req.query("days"));
  const { startDate, now } = buildUsageDateRange(days);

  let rows: UsageRow[];
  let generationRows: GenerationUsageRow[];
  let includeCost: boolean;
  try {
    const usage = schema.modelUsageStatsHourly;
    [{ rows, generationRows }, includeCost] = await Promise.all([
      loadUsageRows(db, and(eq(usage.spaceId, spaceId), gte(usage.bucketStartAt, startDate), lte(usage.bucketStartAt, now)) as SQL),
      canViewSpaceCost(user, spaceId),
    ]);
  } catch (error) {
    logger.error("[usage] DB query failed", error);
    return c.json({ message: "failed to load usage data" }, 500);
  }

  const usage = aggregateUsage(rows, generationRows);
  return c.json({ ...(includeCost ? usage : stripUsageCost(usage)), days });
});

export default router;
