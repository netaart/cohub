import { sql } from "drizzle-orm";
import { sharedSessionActivity, spaceViewerFlagsSql } from "../space-list.js";
import {
  compactText,
  escapeLikePattern,
  RECENCY_HALF_LIFE_SECONDS,
  RECENCY_WEIGHT,
  TEXT_WEIGHT,
  toIso,
  visibleSpacesSql,
  type SearchCandidate,
} from "./shared.js";

const MAX_CANDIDATES = 150;

export type SpaceSearchInput = {
  viewerUuid: string;
  query: string;
  spaceId: string | null;
  limit: number;
};

export type SpaceSearchRow = {
  id: string;
  name: string;
  description: string | null;
  ownerUserUuid: string;
  avatarUrl: string | null;
  updatedAt: Date | string | null;
  personalActivityAt: Date | string | null;
  nameScore: number;
  descriptionScore: number;
  membershipPriorityScore: number;
  spaceRelation: "owner" | "member" | "public";
  isPinned: boolean;
  isArchived: boolean;
};

export function buildSpaceSearchQuery(input: SpaceSearchInput) {
  const q = input.query;
  const me = input.viewerUuid;
  const escapedQ = escapeLikePattern(q);
  return sql`
    WITH visible_spaces AS MATERIALIZED (${visibleSpacesSql(me, input.spaceId)}),
    shared_activity AS (
      SELECT space_id, max(last_message_at) AS at FROM (${sharedSessionActivity(me)}) shared GROUP BY space_id
    ),
    matched AS (
      SELECT
        s.id,
        s.name,
        s.description,
        s.user_uuid,
        s.meta #>> '{publicProfile,avatarUrl}' AS avatar_url,
        coalesce(s.last_activity_at, s.updated_at, s.created_at) AS activity_at,
        s.membership_priority_score,
        s.space_relation,
        greatest(own.at, shared.at) AS personal_at,
        scores.name_score,
        scores.description_score
      FROM visible_spaces s
      CROSS JOIN LATERAL (
        SELECT
          CASE
            WHEN lower(s.name) = lower(${q}) THEN 1.00
            WHEN lower(s.name) LIKE lower(${escapedQ}) || '%' ESCAPE '\\' THEN 0.92
            WHEN s.name ILIKE '%' || ${escapedQ} || '%' ESCAPE '\\' THEN 0.74
            ELSE similarity(s.name, ${q}) * 0.70
          END * 0.90 AS name_score,
          CASE
            WHEN lower(coalesce(s.description, '')) = lower(${q}) THEN 1.00
            WHEN lower(coalesce(s.description, '')) LIKE lower(${escapedQ}) || '%' ESCAPE '\\' THEN 0.88
            WHEN coalesce(s.description, '') ILIKE '%' || ${escapedQ} || '%' ESCAPE '\\' THEN 0.68
            ELSE similarity(coalesce(s.description, ''), ${q}) * 0.58
          END * 0.68 AS description_score
      ) scores
      LEFT JOIN LATERAL (
        -- Matches v2_idx_space_sessions_user_space_last_message.
        SELECT ss.last_message_at AS at
        FROM v2.space_sessions ss
        WHERE s.space_relation <> 'public'
          AND ss.user_uuid = ${me}
          AND ss.space_id = s.id
          AND ss.last_message_at IS NOT NULL
        ORDER BY ss.last_message_at DESC NULLS LAST, ss.id DESC
        LIMIT 1
      ) own ON true
      LEFT JOIN shared_activity shared ON shared.space_id = s.id
      WHERE
        s.name ILIKE '%' || ${escapedQ} || '%' ESCAPE '\\'
        OR s.description ILIKE '%' || ${escapedQ} || '%' ESCAPE '\\'
        OR s.name % ${q}
        OR s.description % ${q}
    )
    SELECT ranked.*, ${spaceViewerFlagsSql(me, sql`ranked.id`)}
    FROM (
      SELECT
        id,
        name,
        description,
        user_uuid AS "ownerUserUuid",
        avatar_url AS "avatarUrl",
        activity_at AS "updatedAt",
        personal_at AS "personalActivityAt",
        name_score AS "nameScore",
        description_score AS "descriptionScore",
        membership_priority_score AS "membershipPriorityScore",
        space_relation AS "spaceRelation"
      FROM matched
      ORDER BY
        CASE space_relation WHEN 'owner' THEN 0 WHEN 'member' THEN 1 ELSE 2 END,
        greatest(name_score, description_score) * ${TEXT_WEIGHT}
          + coalesce(1 / (1 + extract(epoch FROM now() - personal_at) / ${RECENCY_HALF_LIFE_SECONDS}), 0) * ${RECENCY_WEIGHT} DESC,
        personal_at DESC NULLS LAST,
        activity_at DESC NULLS LAST,
        id
      LIMIT ${Math.min(input.limit * 3, MAX_CANDIDATES)}
    ) ranked`;
}

const SPACE_TIER = { owner: 0, member: 1, public: 2 } as const;

export function toSpaceCandidates(rows: readonly SpaceSearchRow[]): SearchCandidate[] {
  return rows.map((row) => {
    const nameScore = Number(row.nameScore);
    const descriptionScore = Number(row.descriptionScore);
    return {
      type: "space",
      id: row.id,
      spaceId: row.id,
      sessionId: null,
      title: row.name,
      excerpt: compactText(row.description, 220),
      spaceName: row.name,
      spaceAvatarUrl: row.avatarUrl,
      ownerUserUuid: row.ownerUserUuid,
      matchedField: nameScore >= descriptionScore ? "name" : "description",
      href: `/spaces/${row.id}`,
      updatedAt: toIso(row.updatedAt),
      recencyAt: toIso(row.personalActivityAt),
      isPinned: row.isPinned,
      isArchived: row.isArchived,
      textScore: Math.max(nameScore, descriptionScore),
      typePriorityScore: 1,
      membershipPriorityScore: Number(row.membershipPriorityScore),
      viewerTier: SPACE_TIER[row.spaceRelation],
      viewerRelation: null,
    };
  });
}
