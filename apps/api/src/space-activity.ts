import type { SpaceRole } from "@cohub/db";
import {
	appViewStatsHourly,
	apps,
	modelUsageStatsHourly,
	spaceMembers,
	spaces,
} from "@cohub/db";
import { MODEL_USAGE_NO_SESSION } from "@cohub/core/model-usage";
import type { UsageAttributionRanking } from "@cohub/protocol/model-usage";
import { and, desc, eq, gte, lt, lte, sql, type SQL } from "drizzle-orm";
import { createLogger } from "@cohub/infra/logging";
import { db } from "./db/index.js";
import {
	aggregateUsage,
	aggregateUserModelRankings,
	buildUsageDateRange,
	loadUsageRows,
	resolveUsageDays,
	stripUsageCost,
	type GenerationUsageRow,
	type UsageAggregation,
	type UsageRow,
	type UserModelRankings,
} from "./usage-aggregation.js";
import { appTitle, loadAttributionRankings, type SpaceAttributionView } from "./usage-attributions.js";
import {
	fallbackPublicUserProfile,
	getProfilesByUuids,
	type PublicUserProfile,
} from "./user-profiles.js";

const logger = createLogger({ serviceName: "cohub-api" });

export const touchSpaceActivity = async (spaceId: string, at = new Date()) => {
	await db.update(spaces).set({
		lastActivityAt: at,
	}).where(eq(spaces.id, spaceId));
};

const toFiniteNumber = (value: unknown): number => {
	const number = Number(value);
	return Number.isFinite(number) ? number : 0;
};

const toIso = (value: Date | string | null) => {
	if (!value) return null;
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export type SpaceActivityAppRanking = {
	appId: string;
	slug: string;
	title: string;
	status: "published" | "disabled";
	viewCount: number;
};

export type SpaceActivityContributor = {
	userUuid: string;
	role: SpaceRole | null;
	tokens: number;
	requests: number;
	costTotal: number;
	/** Distinct sessions with usage inside the selected range. */
	sessionCount: number;
	lastActiveAt: string | null;
	profile: PublicUserProfile | null;
};

export type SpaceActivityContributors = {
	items: SpaceActivityContributor[];
	/** Total space members — independent of the selected range. */
	memberCount: number;
};

export type SpaceActivityResponse = UsageAggregation & {
	days: number;
	rankings: UserModelRankings & {
		apps: SpaceActivityAppRanking[];
		attributions: UsageAttributionRanking[];
	};
	contributors: SpaceActivityContributors;
};

export function stripActivityCost(
	activity: SpaceActivityResponse,
): SpaceActivityResponse {
	return {
		...stripUsageCost(activity),
		rankings: {
			...activity.rankings,
			llmModels: activity.rankings.llmModels.map((row) => ({
				...row,
				costTotal: 0,
			})),
			generationModels: activity.rankings.generationModels.map((row) => ({
				...row,
				costTotal: 0,
			})),
			attributions: activity.rankings.attributions.map((row) => ({
				...row,
				costTotal: 0,
				chargedUsd: null,
				chargedComplete: false,
			})),
		},
		contributors: {
			...activity.contributors,
			items: activity.contributors.items.map((row) => ({
				...row,
				costTotal: 0,
			})),
		},
	};
}

/** Keep contributor rows bounded no matter how large the space grows. */
export const MAX_CONTRIBUTORS = 50;
/** Mirror the /me/activity app ranking depth. */
const MAX_APP_RANKINGS = 5;

type ContributorUsageRow = {
	userUuid: string;
	tokens: number;
	requests: number;
	costTotal: number;
	sessionCount: number;
	lastActiveAt: Date | string | null;
};

type SpaceAppRow = {
	id: string;
	slug: string;
	status: string;
	meta: unknown;
	viewCount: number;
};

/** postgres.js raw parameters must use serialized timestamp values. */
export function serializeActivityRange(startDate: Date, now: Date) {
	return {
		startAt: startDate.toISOString(),
		endAt: now.toISOString(),
	};
}

/**
 * Aggregated in PostgreSQL, so Node receives at most MAX_CONTRIBUTORS rows and never
 * loads a range's per-hour/per-session detail rows.
 */
function contributorUsageQuery(
	spaceId: string,
	startDate: Date,
	now: Date,
) {
	const { startAt, endAt } = serializeActivityRange(startDate, now);
	return db.execute<ContributorUsageRow>(sql`
		SELECT
			user_id AS "userUuid",
			COALESCE(SUM(total_tokens), 0)::double precision AS tokens,
			COALESCE(SUM(request_count), 0)::double precision AS requests,
			COALESCE(SUM(cost_total_usd), 0)::double precision AS "costTotal",
			COUNT(DISTINCT NULLIF(session_id, ${MODEL_USAGE_NO_SESSION}::uuid))::int AS "sessionCount",
			MAX(bucket_start_at) AS "lastActiveAt"
		FROM v2.model_usage_stats_hourly
		WHERE
			space_id = ${spaceId}::uuid
			AND bucket_start_at >= ${startAt}::timestamptz
			AND bucket_start_at <= ${endAt}::timestamptz
			AND user_id <> ''
		GROUP BY user_id
		ORDER BY
			SUM(total_tokens) DESC,
			SUM(request_count) DESC,
			user_id ASC
		LIMIT ${MAX_CONTRIBUTORS}
	`);
}

/**
 * Rank apps by view count inside the range. Shared title resolution with
 * /me/activity's work ranking (meta.title > meta.name > meta.extracted.title).
 */
function rankSpaceApps(rows: SpaceAppRow[]): SpaceActivityAppRanking[] {
	return rows
		.map((row) => {
			const status: SpaceActivityAppRanking["status"] =
				row.status === "published" ? "published" : "disabled";
			return {
				appId: row.id,
				slug: row.slug,
				title: appTitle(row.meta, row.slug),
				status,
				viewCount: toFiniteNumber(row.viewCount),
			};
		})
		.sort((a, b) => b.viewCount - a.viewCount)
		.slice(0, MAX_APP_RANKINGS);
}

/**
 * Load everything the space Activity page renders. Hourly data is grouped in
 * PostgreSQL by its reporting dimensions before it reaches Node. The shared
 * reducers then preserve the existing response semantics and model lists.
 */
export async function loadSpaceActivity(input: {
	spaceId: string;
	daysParam: string | undefined;
	masked: boolean;
	attributionView: SpaceAttributionView;
}): Promise<SpaceActivityResponse> {
	const days = resolveUsageDays(input.daysParam);
	const { startDate, now } = buildUsageDateRange(days);

	const usageWhere = and(
		eq(modelUsageStatsHourly.spaceId, input.spaceId),
		gte(modelUsageStatsHourly.bucketStartAt, startDate),
		lte(modelUsageStatsHourly.bucketStartAt, now),
	) as SQL;
	let usageRows: { rows: UsageRow[]; generationRows: GenerationUsageRow[] };
	let memberRows: { userId: string; role: SpaceRole }[];
	let appRows: SpaceAppRow[];
	let contributorRows: ContributorUsageRow[];
	let attributions: UsageAttributionRanking[];
	try {
		[usageRows, memberRows, appRows, contributorRows, attributions] =
			await Promise.all([
				loadUsageRows(db, usageWhere, { masked: input.masked }),
				db
					.select({ userId: spaceMembers.userId, role: spaceMembers.role })
					.from(spaceMembers)
					.where(eq(spaceMembers.spaceId, input.spaceId)),
				db
					.select({
						id: apps.id,
						slug: apps.slug,
						status: apps.status,
						meta: apps.meta,
						viewCount: sql<number>`coalesce(sum(${appViewStatsHourly.viewCount}), 0)`,
					})
					.from(apps)
					.leftJoin(
						appViewStatsHourly,
						and(
							eq(appViewStatsHourly.appId, apps.id),
							gte(appViewStatsHourly.bucketStartAt, startDate),
							lt(appViewStatsHourly.bucketStartAt, new Date(now.getTime() + 1)),
						),
					)
					.where(eq(apps.spaceId, input.spaceId))
					.groupBy(apps.id, apps.slug, apps.status, apps.meta)
					.orderBy(desc(sql`coalesce(sum(${appViewStatsHourly.viewCount}), 0)`))
					.limit(MAX_APP_RANKINGS),
				contributorUsageQuery(input.spaceId, startDate, now),
				loadAttributionRankings(db, usageWhere, "space_wallet", input.attributionView),
			]);
	} catch (error) {
		logger.error("[space-activity] DB query failed", error);
		throw error;
	}

	const usage = aggregateUsage(usageRows.rows, usageRows.generationRows);
	const modelRankings = aggregateUserModelRankings(usageRows.rows, usageRows.generationRows);

	// Profiles load only for the contributors actually returned (≤50 rows).
	const contributorUuids = contributorRows.map((row) => row.userUuid);
	const profiles = contributorUuids.length
		? await getProfilesByUuids(contributorUuids)
		: new Map<string, PublicUserProfile>();
	const profileOf = (userId: string) =>
		profiles.get(userId) ?? fallbackPublicUserProfile(userId);

	// Roles join in memory: the member projection is tiny compared with usage.
	const rolesByUser = new Map(
		memberRows.map((row) => [row.userId, row.role] as const),
	);
	const contributors: SpaceActivityContributor[] = contributorRows
		.slice(0, MAX_CONTRIBUTORS)
		.map((row) => ({
		userUuid: row.userUuid,
		role: rolesByUser.get(row.userUuid) ?? null,
		tokens: toFiniteNumber(row.tokens),
		requests: toFiniteNumber(row.requests),
		costTotal: toFiniteNumber(row.costTotal),
		sessionCount: toFiniteNumber(row.sessionCount),
		lastActiveAt: toIso(row.lastActiveAt),
		profile: profileOf(row.userUuid),
		}));

	return {
		...usage,
		days,
		rankings: {
			llmModels: modelRankings.llmModels,
			generationModels: modelRankings.generationModels,
			apps: rankSpaceApps(appRows),
			attributions,
		},
		contributors: {
			items: contributors,
			memberCount: memberRows.length,
		},
	};
}
