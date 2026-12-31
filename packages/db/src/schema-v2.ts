import { sql } from "drizzle-orm";
import {
  pgSchema,
  uuid,
  varchar,
  text,
  timestamp,
  index,
  integer,
  bigint,
  numeric,
  boolean,
  jsonb,
  uniqueIndex,
  unique,
  primaryKey,
  check,
  doublePrecision,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { ContentBlock } from "@cohub/protocol/core";
import type { TaskPayload } from "@cohub/protocol/task";
import type { ByokProviderKind, ByokProviderStatus, ConnectionStatus, ConnectorId, NotificationChannelSettings, NotificationKind, PushTransport, UsageLimits } from "@cohub/protocol";
import type {
  SessionTurnExecutionKind,
  SessionTurnIntent,
  HarnessArchiveIndex,
  SessionTurnIntermediateIndex,
  SessionTurnIntermediateSummary,
  SessionTurnStatus,
  SessionTurnSummary,
  TurnStatsRecord,
} from "@cohub/protocol/model";

export type SpaceRole = "host" | "builder" | "guest";
export type AccessPolicyRole = "builder" | "guest" | null;
export type AccessPolicyResourceType = "space" | "session";
export type ReferralCodeStatus = "active" | "revoked";
export type ReferralStatus = "pending" | "qualified" | "rewarded" | "expired" | "ineligible" | "capped";

/** Endpoints of a reference: the kinds of resources that can point or be pointed at. */
export type ReferenceResourceType =
  | "turn"
  | "session"
  | "space"
  | "checkpoint"
  | "file"
  | "app";

/** The nature of a reference between two resources. */
export type ReferenceKind =
  | "session_fork"
  | "space_fork"
  | "checkpoint_fork"
  | "mod"
  | "mention"
  | "tool_call"
  | "turn_trigger"
  | "agent_tool_file_read"
  | "agent_tool_file_write"
  | "agent_tool_file_edit"
  | "agent_tool_file_ls"
  | "agent_tool_file_find"
  | "agent_tool_file_grep";

export const v2 = pgSchema("v2");

export type AccountDeactivationChanges = {
  accessPolicies: Array<{ resourceType: AccessPolicyResourceType; resourceId: string; signedInUserRole: SpaceRole | null; anonymousUserRole: SpaceRole | null }>;
  apps: Array<{ id: string; visibility: string }>;
  cronJobs: string[];
  connections: Array<{ id: string; status: ConnectionStatus }>;
  byokProviders: Array<{ id: string; status: ByokProviderStatus; expiresAt: string }>;
  pushTargets: string[];
  spaceInvitations: string[];
  neverSandboxSpaceIds?: string[];
  spaceEnv?: Array<{ spaceId: string; name: string }>;
};

export type AccountDeactivationRecord = {
  reason: string;
  operator: string;
  profile: Record<string, unknown>;
  changes: AccountDeactivationChanges;
  logtoSuspendedAt: string | null;
  completedAt: string | null;
};

export const userProfiles = v2.table(
  "user_profiles",
  {
    userUuid: varchar("user_uuid", { length: 255 }).primaryKey(),
    logtoUserId: varchar("logto_user_id", { length: 255 }).notNull(),
    username: varchar("username", { length: 39 }),
    displayName: varchar("display_name", { length: 120 }).notNull(),
    avatarUrl: text("avatar_url"),
    email: varchar("email", { length: 320 }),
    locale: varchar("locale", { length: 16 }),
    source: jsonb("source").$type<Record<string, unknown>>().notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    deactivation: jsonb("deactivation").$type<AccountDeactivationRecord>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    logtoUserIdUniqueIdx: uniqueIndex("v2_uq_user_profiles_logto_user_id").on(
      table.logtoUserId,
    ),
    updatedAtIdx: index("v2_idx_user_profiles_updated_at").on(table.updatedAt),
    usernameUniqueIdx: uniqueIndex("v2_uq_user_profiles_username").on(table.username),
  }),
);

export const userMetadata = v2.table(
  "user_metadata",
  {
    userUuid: varchar("user_uuid", { length: 255 }).notNull().references(() => userProfiles.userUuid, { onDelete: "cascade" }),
    namespace: varchar("namespace", { length: 64 }).notNull(),
    publicData: jsonb("public_data").$type<Record<string, unknown>>().notNull(),
    privateData: jsonb("private_data").$type<Record<string, unknown>>().notNull(),
    sizeBytes: integer("size_bytes").notNull(),
  },
  (table) => [primaryKey({ name: "v2_pk_user_metadata", columns: [table.userUuid, table.namespace] })],
);

export type SlugHistoryEntityType = "username" | "space";

/**
 * Old public slugs. An unclaimed old slug redirects to its latest former holder's current
 * slug; anyone may claim it again, and the live holder then always wins.
 */
export const slugHistory = v2.table(
  "slug_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entityType: text("entity_type").$type<SlugHistoryEntityType>().notNull(),
    entityId: text("entity_id").notNull(),
    ownerUuid: text("owner_uuid"),
    oldSlug: varchar("old_slug", { length: 80 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    oldSlugIdx: index("v2_idx_slug_history_old_slug").on(table.entityType, table.oldSlug, table.createdAt.desc()),
    ownerOldSlugIdx: index("v2_idx_slug_history_owner_old_slug")
      .on(table.entityType, table.ownerUuid, table.oldSlug, table.createdAt.desc()),
    entityIdx: index("v2_idx_slug_history_entity").on(table.entityType, table.entityId, table.createdAt.desc()),
    entityTypeCheck: check("v2_chk_slug_history_entity_type", sql`${table.entityType} in ('username', 'space')`),
  }),
);


/** Superseded by v2.user_connections; kept for scripts/migrate-channels.ts until the next release drops it. */
export const userChannels = v2.table(
  "user_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userUuid: varchar("user_uuid", { length: 255 }).notNull(),
    provider: varchar("provider", { length: 50 }).notNull(),
    name: varchar("name", { length: 255 }),
    credentials: jsonb("credentials").notNull(),
    status: varchar("status", { length: 20 }).default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    userUuidIdx: index("v2_idx_user_channels_user_uuid").on(table.userUuid),
    providerIdx: index("v2_idx_user_channels_provider").on(table.provider),
  }),
);

export const spaces = v2.table(
  "spaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userUuid: varchar("user_uuid", { length: 255 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 80 }),
    description: text("description"),
    storageRepoName: varchar("storage_repo_name", { length: 255 }),
    baseCheckpointId: uuid("base_checkpoint_id"),
    headCheckpointId: uuid("head_checkpoint_id"),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
  },
  (table) => ({
    userActivityIdx: index("v2_idx_spaces_user_activity").on(table.userUuid, table.lastActivityAt.desc().nullsLast(), table.createdAt.desc().nullsLast()),
    suspendedIdx: index("v2_idx_spaces_suspended").on(table.id).where(sql`${table.suspendedAt} is not null`),
    baseCheckpointIdx: index("v2_idx_spaces_base_checkpoint_id").on(table.baseCheckpointId),
    headCheckpointIdx: index("v2_idx_spaces_head_checkpoint_id").on(table.headCheckpointId),
    lastActivityIdx: index("v2_idx_spaces_last_activity_at").on(table.lastActivityAt.desc().nullsLast(), table.createdAt.desc().nullsLast()),
    nameSearchIdx: index("v2_idx_spaces_name_trgm").using("gin", table.name.op("gin_trgm_ops")),
    descriptionSearchIdx: index("v2_idx_spaces_description_trgm").using("gin", table.description.op("gin_trgm_ops")),
    userSpaceNameUniqueIdx: uniqueIndex("v2_uq_spaces_user_name").on(table.userUuid, table.name),
    userSpaceSlugUniqueIdx: uniqueIndex("v2_uq_spaces_user_slug")
      .on(table.userUuid, table.slug)
      .where(sql`${table.slug} is not null`),
    spaceSlugFormatCheck: check(
      "v2_chk_spaces_slug_format",
      sql`${table.slug} is null or (length(${table.slug}) between 1 and 80 and ${table.slug} !~ '[^a-z0-9_-]' and left(${table.slug}, 1) ~ '[a-z0-9]' and right(${table.slug}, 1) ~ '[a-z0-9]')`,
    ),
  }),
);

export const spaceEnv = v2.table(
  "space_env",
  {
    spaceId: uuid("space_id").notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    sealed: text("sealed").notNull(),
    secret: boolean("secret").notNull().default(false),
    size: integer("size").notNull(),
    updatedBy: varchar("updated_by", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ name: "v2_pk_space_env", columns: [table.spaceId, table.name] }),
  }),
);

export const spaceMods = v2.table(
  "space_mods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    modSpaceId: uuid("mod_space_id").notNull(),
    name: varchar("name", { length: 255 }),
    mountSlug: varchar("mount_slug", { length: 64 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_space_mods_space_id").on(table.spaceId),
    modSpaceIdx: index("v2_idx_space_mods_mod_space_id").on(table.modSpaceId),
    spaceModUniqueIdx: uniqueIndex("v2_uq_space_mods_space_mod").on(
      table.spaceId,
      table.modSpaceId,
    ),
    spaceMountSlugUniqueIdx: uniqueIndex("v2_uq_space_mods_space_mount_slug").on(
      table.spaceId,
      table.mountSlug,
    ),
  }),
);

export const spaceSandboxes = v2.table(
  "space_sandboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    provider: varchar("provider", { length: 20 }).notNull().default("cloud"),
    status: varchar("status", { length: 30 }).notNull().default("pending"),
    runtimeStatus: varchar("runtime_status", { length: 30 }).notNull().default("unknown"),
    podName: varchar("pod_name", { length: 255 }),
    desiredImage: text("desired_image"),
    reportedImageVersion: varchar("reported_image_version", { length: 255 }),
    reportedAt: timestamp("reported_at", { withTimezone: true }),
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true }),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    stopReason: varchar("stop_reason", { length: 30 }),
    meta: jsonb("meta"),
    /** The machine serving this Space through the relay, from `machineRoot` on it. */
    machineId: uuid("machine_id"),
    machineRoot: text("machine_root"),
    /** Changes on every bind, so a serving report from an earlier folder is not taken for this one. */
    machineBinding: uuid("machine_binding"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: uniqueIndex("v2_uq_space_sandboxes_space_id").on(table.spaceId),
    machineRootUniqueIdx: uniqueIndex("v2_uq_space_sandboxes_machine_root").on(table.machineId, table.machineRoot).where(sql`${table.machineId} is not null`),
    machineCheck: check(
      "v2_chk_space_sandboxes_machine",
      sql`(${table.machineId} is null and ${table.machineRoot} is null and ${table.machineBinding} is null) or (${table.machineId} is not null and ${table.machineRoot} is not null and ${table.machineBinding} is not null and ${table.provider} = 'local')`,
    ),
    statusIdx: index("v2_idx_space_sandboxes_status").on(table.status),
    desiredImageIdx: index("v2_idx_space_sandboxes_desired_image").on(table.desiredImage),
    reportedImageVersionIdx: index("v2_idx_space_sandboxes_reported_image_version").on(table.reportedImageVersion),
    heartbeatIdx: index("v2_idx_space_sandboxes_last_heartbeat_at").on(table.lastHeartbeatAt),
    activityIdx: index("v2_idx_space_sandboxes_last_activity_at").on(table.lastActivityAt),
    runtimeStatusIdx: index("v2_idx_space_sandboxes_runtime_status").on(table.runtimeStatus),
    stoppedAtIdx: index("v2_idx_space_sandboxes_stopped_at").on(table.stoppedAt),
    providerCheck: check(
      "v2_chk_space_sandboxes_provider",
      sql`${table.provider} in ('cloud', 'local')`,
    ),
  }),
);

/** Last pdu measurement of a cloud workspace; `attemptedAt` fences concurrent scans. */
export const spaceWorkspaceUsage = v2.table(
  "space_workspace_usage",
  {
    spaceId: uuid("space_id").primaryKey(),
    bytes: bigint("bytes", { mode: "number" }),
    measuredAt: timestamp("measured_at", { withTimezone: true }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    changedAt: timestamp("changed_at", { withTimezone: true }),
    failures: integer("failures").notNull().default(0),
    error: text("error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    bytesCheck: check("v2_chk_space_workspace_usage_bytes", sql`${table.bytes} is null or ${table.bytes} >= 0`),
  }),
);

export const checkpoints = v2.table(
  "checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    commitHash: varchar("commit_hash", { length: 40 }).notNull(),
    description: text("description").notNull(),
    parentCheckpointId: uuid("parent_checkpoint_id"),
    rootCheckpointId: uuid("root_checkpoint_id"),
    forkCount: integer("fork_count").notNull().default(0),
    saveVersion: integer("save_version").notNull().default(1),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_checkpoints_space_id").on(table.spaceId),
    parentIdx: index("v2_idx_checkpoints_parent_id").on(table.parentCheckpointId),
    rootIdx: index("v2_idx_checkpoints_root_id").on(table.rootCheckpointId),
    descriptionSearchIdx: index("v2_idx_checkpoints_description_trgm").using("gin", table.description.op("gin_trgm_ops")),
    spaceCommitUniqueIdx: uniqueIndex("v2_uq_checkpoints_space_commit").on(
      table.spaceId,
      table.commitHash,
    ),
  }),
);

export const apps = v2.table(
  "apps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    userUuid: varchar("user_uuid", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 80 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("disabled"),
    visibility: varchar("visibility", { length: 20 }).notNull().default("public"),
    targetType: varchar("target_type", { length: 20 }).notNull(),
    targetRef: text("target_ref").notNull(),
    assetKey: text("asset_key"),
    currentVersionId: uuid("current_version_id"),
    latestVersion: integer("latest_version").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    appScopes: jsonb("app_scopes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    allowedViewerScopes: jsonb("allowed_viewer_scopes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_apps_space_id").on(table.spaceId),
    // Sidebar list: a Space's apps newest-first, with created_at breaking ties.
    spaceUpdatedIdx: index("v2_idx_apps_space_updated").on(
      table.spaceId,
      table.updatedAt.desc().nullsLast(),
      table.createdAt.desc(),
    ),
    userUuidIdx: index("v2_idx_apps_user_uuid").on(table.userUuid),
    statusIdx: index("v2_idx_apps_status").on(table.status),
    visibilityIdx: index("v2_idx_apps_visibility").on(table.visibility),
    statusCheck: check("v2_chk_apps_status", sql`${table.status} in ('published', 'disabled')`),
    visibilityCheck: check("v2_chk_apps_visibility", sql`${table.visibility} in ('public', 'space')`),
    spaceSlugUniqueIdx: uniqueIndex("v2_uq_apps_space_slug").on(table.spaceId, table.slug),
    slugFormatCheck: check(
      "v2_chk_apps_slug_format",
      sql`length(${table.slug}) between 1 and 80 and ${table.slug} !~ '[^a-z0-9_-]' and left(${table.slug}, 1) ~ '[a-z0-9]' and right(${table.slug}, 1) ~ '[a-z0-9]'`,
    ),
  }),
);

export const appVersions = v2.table(
  "app_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id").notNull(),
    version: integer("version").notNull(),
    targetType: varchar("target_type", { length: 20 }).notNull(),
    targetRef: text("target_ref").notNull(),
    assetKey: text("asset_key"),
    contentKind: varchar("content_kind", { length: 20 }).notNull().default("web"),
    artifact: jsonb("artifact").$type<Record<string, unknown>>(),
    /** Optional provenance / notes for this version (e.g. source session/turn). */
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    appIdx: index("v2_idx_app_versions_app_id").on(table.appId),
    appVersionUniqueIdx: uniqueIndex("v2_uq_app_versions_app_version").on(table.appId, table.version),
    contentKindCheck: check("v2_chk_app_versions_content_kind", sql`${table.contentKind} in ('web', 'file', 'board')`),
  }),
);

/**
 * Custom domain bindings for published Apps. Several Apps may claim the same
 * hostname while pending; only one row per hostname may be exclusive
 * (provisioning/active/removing), and only that row owns the Cloudflare
 * custom hostname.
 */
export const appDomains = v2.table(
  "app_domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id").notNull(),
    spaceId: uuid("space_id").notNull(),
    hostname: varchar("hostname", { length: 253 }).notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    verificationToken: varchar("verification_token", { length: 64 }).notNull(),
    tokenIssuedAt: timestamp("token_issued_at", { withTimezone: true }).notNull().defaultNow(),
    providerHostnameId: varchar("provider_hostname_id", { length: 64 }),
    providerStatus: varchar("provider_status", { length: 32 }),
    certificateStatus: varchar("certificate_status", { length: 32 }),
    providerUnhealthySince: timestamp("provider_unhealthy_since", { withTimezone: true }),
    errorCode: varchar("error_code", { length: 32 }),
    errorMessage: text("error_message"),
    removalIntent: varchar("removal_intent", { length: 8 }),
    billingClaimedAt: timestamp("billing_claimed_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    appUniqueIdx: uniqueIndex("v2_uq_app_domains_app").on(table.appId),
    hostnameExclusiveUniqueIdx: uniqueIndex("v2_uq_app_domains_hostname_exclusive")
      .on(table.hostname)
      .where(sql`${table.status} in ('provisioning', 'active', 'removing')`),
    statusCheck: check(
      "v2_chk_app_domains_status",
      sql`${table.status} in ('pending', 'provisioning', 'active', 'failed', 'removing')`,
    ),
    removalIntentCheck: check(
      "v2_chk_app_domains_removal_intent",
      sql`${table.removalIntent} is null or ${table.removalIntent} in ('user', 'failure')`,
    ),
  }),
);

/** Hourly app view rollups, split by the immutable published version and source. */
export const appViewStatsHourly = v2.table(
  "app_view_stats_hourly",
  {
    appId: uuid("app_id").notNull(),
    appVersionId: uuid("app_version_id").notNull(),
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    source: varchar("source", { length: 20 }).notNull(),
    viewCount: bigint("view_count", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    bucketDimensionsUniqueIdx: uniqueIndex("v2_uq_app_view_stats_hourly_bucket_dims").on(
      table.appId,
      table.appVersionId,
      table.bucketStartAt,
      table.source,
    ),
    appBucketIdx: index("v2_idx_app_view_stats_hourly_app_bucket").on(
      table.appId,
      table.bucketStartAt,
    ),
    appVersionIdx: index("v2_idx_app_view_stats_hourly_app_version").on(
      table.appId,
      table.appVersionId,
    ),
  }),
);

/** Immutable promotion configuration for a published app. */
export const appPromotions = v2.table(
  "app_promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    provider: varchar("provider", { length: 64 }).notNull(),
    parameters: jsonb("parameters").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    appIdx: index("v2_idx_app_promotions_app_id").on(table.appId),
    providerCheck: check(
      "v2_chk_app_promotions_provider",
      sql`length(${table.provider}) between 1 and 64 and ${table.provider} !~ '[^a-z0-9_-]'`,
    ),
  }),
);

/** Hourly promotion event counts; no visitor-level data is retained. */
export const appPromotionStatsHourly = v2.table(
  "app_promotion_stats_hourly",
  {
    promotionId: uuid("promotion_id").notNull(),
    appVersionId: uuid("app_version_id").notNull(),
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    eventKey: varchar("event_key", { length: 64 }).notNull(),
    eventCount: bigint("event_count", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    bucketDimensionsUniqueIdx: uniqueIndex("v2_uq_app_promotion_stats_hourly_dims").on(
      table.promotionId,
      table.appVersionId,
      table.bucketStartAt,
      table.eventKey,
    ),
    promotionBucketIdx: index("v2_idx_app_promotion_stats_hourly_promotion_bucket").on(
      table.promotionId,
      table.bucketStartAt,
    ),
  }),
);

/**
 * Per-space viewer grants: a user consents to an app acting on a specific
 * space (or, for `user.*` scopes, on their account). Unique per
 * (app, viewer, space) so one viewer can hold distinct grants for distinct
 * spaces — the app's home space and any space they picked themselves.
 */
export const appViewerGrants = v2.table(
  "app_viewer_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appId: uuid("app_id").notNull(),
    spaceId: uuid("space_id").notNull(),
    viewerUserUuid: varchar("viewer_user_uuid", { length: 255 }).notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    appIdx: index("v2_idx_app_viewer_grants_app_id").on(table.appId),
    spaceIdx: index("v2_idx_app_viewer_grants_space_id").on(table.spaceId),
    viewerIdx: index("v2_idx_app_viewer_grants_viewer_user_uuid").on(table.viewerUserUuid),
    appViewerSpaceUniqueIdx: uniqueIndex("v2_uq_app_viewer_grants_app_viewer_space").on(
      table.appId,
      table.viewerUserUuid,
      table.spaceId,
    ),
  }),
);


export const spaceCommerceBusinesses = v2.table(
  "space_commerce_businesses",
  {
    spaceId: uuid("space_id").primaryKey(),
    billingBusinessKey: varchar("billing_business_key", { length: 128 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    businessKeyUniqueIdx: uniqueIndex("v2_uq_space_commerce_businesses_business_key").on(table.billingBusinessKey),
  }),
);

export const boards = v2.table(
  "boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    title: text("title").notNull(),
    version: integer("version").notNull().default(0),
    /** Board settings (background, grid, enter motion), compact. */
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    /** Shared playback clock, null when nothing plays for everyone. */
    playback: jsonb("playback").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_boards_space_id").on(table.spaceId),
    updatedAtIdx: index("v2_idx_boards_updated_at").on(table.updatedAt),
  }),
);

/**
 * One row per item. `data` holds the compact item; the columns beside it are
 * projections the server maintains for queries: hierarchy (`parent_id`, `z`),
 * world bounds for viewport reads, the Space file it shows (`src`) and the items
 * its placement follows: an arrow's bound ends or its attach target (`binds`).
 */
export const boardItems = v2.table(
  "board_items",
  {
    boardId: uuid("board_id").notNull(),
    id: text("id").notNull(),
    type: varchar("type", { length: 80 }).notNull(),
    parentId: text("parent_id"),
    z: doublePrecision("z").notNull().default(0),
    minX: doublePrecision("min_x").notNull(),
    minY: doublePrecision("min_y").notNull(),
    maxX: doublePrecision("max_x").notNull(),
    maxY: doublePrecision("max_y").notNull(),
    src: text("src"),
    binds: text("binds").array().notNull().default(sql`'{}'::text[]`),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** Board version that last wrote this row. */
    version: integer("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    primary: uniqueIndex("v2_uq_board_items_board_id").on(table.boardId, table.id),
    parentIdx: index("v2_idx_board_items_parent").on(table.boardId, table.parentId, table.z),
    boundsIdx: index("v2_idx_board_items_bounds").using(
      "gist",
      sql`box(point(${table.minX}, ${table.minY}), point(${table.maxX}, ${table.maxY}))`,
    ),
    srcIdx: index("v2_idx_board_items_src").on(table.boardId, table.src),
    taskSrcIdx: index("v2_idx_board_items_task_src").on(table.src).where(sql`${table.type} = 'task'`),
    sessionSrcIdx: index("v2_idx_board_items_session_src").on(table.src).where(sql`${table.type} = 'session'`),
    bindsIdx: index("v2_idx_board_items_binds").using("gin", table.binds),
  }),
);

/** Animation headers; their tracks are rows of `board_tracks`. */
export const boardAnimations = v2.table(
  "board_animations",
  {
    boardId: uuid("board_id").notNull(),
    id: text("id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** Bumps on any header or track change, so playback can detect a stale timeline. */
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    primary: uniqueIndex("v2_uq_board_animations_board_id").on(table.boardId, table.id),
  }),
);

/**
 * One row per track, so editing one keyframe rewrites one row and writers on
 * different tracks never conflict. `refs` lists every id the track names.
 */
export const boardTracks = v2.table(
  "board_tracks",
  {
    boardId: uuid("board_id").notNull(),
    animationId: text("animation_id").notNull(),
    id: text("id").notNull(),
    target: text("target").notNull(),
    refs: text("refs").array().notNull().default(sql`'{}'::text[]`),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  },
  (table) => ({
    primary: uniqueIndex("v2_uq_board_tracks_animation_id").on(table.boardId, table.animationId, table.id),
    refsIdx: index("v2_idx_board_tracks_refs").using("gin", table.refs),
  }),
);

export const boardTransactions = v2.table(
  "board_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id").notNull(),
    txId: text("tx_id").notNull(),
    baseVersion: integer("base_version").notNull(),
    /** Null for a write that changed nothing. */
    resultVersion: integer("result_version"),
    actorId: varchar("actor_id", { length: 255 }).notNull(),
    clientId: text("client_id"),
    /** The patch as submitted. */
    patch: jsonb("patch").$type<Record<string, unknown>>().notNull(),
    /** `{ before, after }` state of every changed entity; null before protocol v3. */
    changes: jsonb("changes").$type<Record<string, unknown>>(),
    receipt: jsonb("receipt").$type<Record<string, unknown>>().notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardTxUniqueIdx: uniqueIndex("v2_uq_board_transactions_board_tx").on(table.boardId, table.txId),
    boardVersionUniqueIdx: uniqueIndex("v2_uq_board_transactions_board_version")
      .on(table.boardId, table.resultVersion)
      .where(sql`${table.resultVersion} is not null`),
  }),
);

export const boardCheckpoints = v2.table(
  "board_checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    checkpointId: uuid("checkpoint_id").notNull(),
    sourceBoardId: uuid("source_board_id").notNull(),
    sourceSpaceId: uuid("source_space_id").notNull(),
    sourceVersion: integer("source_version").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    checkpointBoardUniqueIdx: uniqueIndex("v2_uq_board_checkpoints_board").on(table.checkpointId, table.sourceBoardId),
    checkpointIdx: index("v2_idx_board_checkpoints_checkpoint_id").on(table.checkpointId),
  }),
);

export const proposals = v2.table(
  "proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    sourceCheckpointId: uuid("source_checkpoint_id").notNull(),
    targetSpaceId: uuid("target_space_id").notNull(),
    sourceBranchName: varchar("source_branch_name", { length: 255 }),
    targetBranchName: varchar("target_branch_name", { length: 255 }),
    externalPrId: varchar("external_pr_id", { length: 255 }),
    status: varchar("status", { length: 20 }).default("open"),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    targetSpaceIdx: index("v2_idx_proposals_target_space_id").on(table.targetSpaceId),
    sourceCheckpointIdx: index("v2_idx_proposals_source_checkpoint_id").on(table.sourceCheckpointId),
    statusIdx: index("v2_idx_proposals_status").on(table.status),
  }),
);

/** A connection a Space uses as a channel. `scope` lists the chats it covers; null covers every chat no other Space claimed. */
export const spaceChannels = v2.table(
  "space_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    // Column renamed to connection_id once nothing reads v2.user_channels.
    connectionId: uuid("channel_id").notNull(),
    scope: jsonb("scope").$type<string[]>(),
    actions: jsonb("actions").$type<string[]>().notNull().default([]),
    config: jsonb("config"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_space_channels_space").on(table.spaceId),
    spaceConnectionIdx: uniqueIndex("v2_uq_space_channels_space_connection").on(table.spaceId, table.connectionId),
    unscopedIdx: uniqueIndex("v2_uq_space_channels_unscoped").on(table.connectionId).where(sql`${table.scope} is null`),
    connectionIdx: index("v2_idx_space_channels_connection").on(table.connectionId),
  }),
);

export const spaceSessions = v2.table(
  "space_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    userUuid: varchar("user_uuid", { length: 255 }),
    title: varchar("title", { length: 255 }),
    source: varchar("source", { length: 255 }),
    status: varchar("status", { length: 50 }).default("active"),
    externalSessionId: text("external_session_id"),
    meta: jsonb("meta"),
    latestMessageText: text("latest_message_text"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastMessageId: uuid("last_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    spaceIdx: index("v2_idx_space_sessions_space_id").on(table.spaceId),
    userUuidIdx: index("v2_idx_space_sessions_user_uuid").on(table.userUuid),
    lastMessageIdx: index("v2_idx_space_sessions_last_message_id").on(table.lastMessageId),
    lastMessageAtIdx: index("v2_idx_space_sessions_last_message_at").on(table.lastMessageAt),
    titleSearchIdx: index("v2_idx_space_sessions_title_trgm").using("gin", table.title.op("gin_trgm_ops")),
    latestMessageTextSearchIdx: index("v2_idx_space_sessions_latest_message_text_trgm").using("gin", table.latestMessageText.op("gin_trgm_ops")),
    spaceLastMessageIdx: index("v2_idx_space_sessions_space_last_message_id").on(
      table.spaceId,
      table.lastMessageAt.desc().nullsLast(),
      table.id.desc(),
    ),
    // Speeds up /me/sessions creator branch: user_uuid + activity order.
    userLastMessageIdx: index("v2_idx_space_sessions_user_last_message").on(
      table.userUuid,
      table.lastMessageAt.desc().nullsLast(),
      table.id.desc(),
    ),
    userSpaceLastMessageIdx: index("v2_idx_space_sessions_user_space_last_message")
      .on(table.userUuid, table.spaceId, table.lastMessageAt.desc().nullsLast(), table.id.desc())
      .where(sql`${table.lastMessageAt} is not null`),
    // Speeds up participant membership: meta.participants.userUuids ? userUuid.
    participantUserUuidsIdx: index("v2_idx_space_sessions_participant_user_uuids").using(
      "gin",
      sql`(${table.meta} -> 'participants' -> 'userUuids')`,
    ),
    // Sessions whose participants are not just the creator; the recent Space list's participants segment repeats this predicate.
    sharedParticipantUserUuidsIdx: index("v2_idx_space_sessions_shared_participant_user_uuids").using(
      "gin",
      sql`(${table.meta} -> 'participants' -> 'userUuids')`,
    ).where(sql`((${table.meta} -> 'participants' -> 'userUuids') -> 1) is not null or ((${table.meta} -> 'participants' -> 'userUuids') ->> 0) <> coalesce(${table.userUuid}, '')`),
  }),
);

export const sessionHookStates = v2.table(
  "session_hook_states",
  {
    sessionId: uuid("session_id").notNull().references(() => spaceSessions.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 255 }).notNull(),
    scope: text("scope").$type<"space" | "platform">().notNull(),
    path: text("path").notNull(),
    version: integer("version").notNull(),
    state: jsonb("state").$type<Record<string, unknown>>(),
    revision: uuid("revision").notNull().defaultRandom(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "v2_pk_session_hook_states", columns: [t.sessionId, t.userId, t.scope, t.path] })],
);

export const sessionForks = v2.table(
  "session_forks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    parentSessionId: uuid("parent_session_id").notNull(),
    childSessionId: uuid("child_session_id").notNull(),
    rootSessionId: uuid("root_session_id").notNull(),
    depth: integer("depth").notNull(),
    anchorSourceSessionId: uuid("anchor_source_session_id").notNull(),
    anchorTurnId: uuid("anchor_turn_id").notNull(),
    anchorSequence: integer("anchor_sequence").notNull(),
    ancestorSessionIds: uuid("ancestor_session_ids").array().notNull(),
    sessionPath: uuid("session_path").array().notNull(),
    createdBy: varchar("created_by", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    childUniqueIdx: uniqueIndex("v2_uq_session_forks_child").on(table.childSessionId),
    parentIdx: index("v2_idx_session_forks_parent").on(table.parentSessionId),
    rootDepthIdx: index("v2_idx_session_forks_root_depth").on(table.rootSessionId, table.depth, table.createdAt),
    anchorTurnIdx: index("v2_idx_session_forks_anchor_turn").on(table.anchorTurnId),
  }),
);

export const sessionTurnSegments = v2.table(
  "session_turn_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    sourceSessionId: uuid("source_session_id").notNull(),
    fromSequence: integer("from_sequence").notNull(),
    toSequence: integer("to_sequence"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionOrdinalUniqueIdx: uniqueIndex("v2_uq_session_turn_segments_session_ordinal").on(table.sessionId, table.ordinal),
    sessionIdx: index("v2_idx_session_turn_segments_session").on(table.sessionId, table.ordinal),
    sourceIdx: index("v2_idx_session_turn_segments_source").on(table.sourceSessionId),
  }),
);

export const spaceSessionBindings = v2.table(
  "space_session_bindings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    spaceSessionId: uuid("space_session_id").notNull(),
    spaceChannelId: uuid("space_channel_id").notNull(),
    provider: varchar("provider", { length: 50 }).notNull(),
    bindingKey: varchar("binding_key", { length: 255 }).notNull(),
    externalChatId: varchar("external_chat_id", { length: 255 }).notNull(),
    status: varchar("status", { length: 20 }).default("active"),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  },
  (table) => ({
    spaceIdx: index("v2_idx_space_session_bindings_space").on(table.spaceId),
    sessionIdx: index("v2_idx_space_session_bindings_session").on(table.spaceSessionId),
    channelRecentIdx: index("v2_idx_space_session_bindings_channel_recent").on(table.spaceChannelId, table.lastMessageAt.desc()),
    bindingKeyIdx: index("v2_idx_space_session_bindings_binding_key").on(table.bindingKey),
    externalChatIdx: index("v2_idx_space_session_bindings_external_chat").on(table.externalChatId),
    uniqueChannelBinding: uniqueIndex("v2_uq_space_session_bindings_channel_binding").on(
      table.spaceChannelId,
      table.bindingKey,
    ),
  }),
);

export const providerMessageRefs = v2.table(
  "provider_message_refs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: varchar("provider", { length: 50 }).notNull(),
    spaceId: uuid("space_id").notNull(),
    spaceSessionId: uuid("space_session_id").notNull(),
    spaceChannelId: uuid("space_channel_id"),
    sessionMessageId: uuid("session_message_id"),
    direction: varchar("direction", { length: 20 }).notNull(),
    externalConversationId: varchar("external_conversation_id", { length: 255 }).notNull(),
    externalMessageId: varchar("external_message_id", { length: 255 }).notNull(),
    parentExternalConversationId: varchar("parent_external_conversation_id", { length: 255 }),
    parentExternalMessageId: varchar("parent_external_message_id", { length: 255 }),
    externalAuthorId: varchar("external_author_id", { length: 255 }),
    externalAuthorName: varchar("external_author_name", { length: 255 }),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    providerConversationIdx: index("v2_idx_provider_message_refs_provider_conversation").on(
      table.provider,
      table.externalConversationId,
    ),
    providerMessageIdx: uniqueIndex("v2_uq_provider_message_refs_provider_message").on(
      table.provider,
      table.externalConversationId,
      table.externalMessageId,
      table.direction,
    ),
    spaceSessionIdx: index("v2_idx_provider_message_refs_space_session").on(table.spaceSessionId),
    sessionMessageIdx: index("v2_idx_provider_message_refs_session_message").on(
      table.sessionMessageId,
    ),
    parentMessageIdx: index("v2_idx_provider_message_refs_parent_message").on(
      table.provider,
      table.parentExternalConversationId,
      table.parentExternalMessageId,
    ),
    spaceChannelIdx: index("v2_idx_provider_message_refs_space_channel").on(table.spaceChannelId),
  }),
);

export const ACTIVE_SESSION_TURN_STATUSES = ["queued", "running", "abort_requested"] as const satisfies readonly SessionTurnStatus[];

// Literal SQL, not bound params, so prepared generic plans still match the partial index.
export const sessionTurnIsActive = (status: AnyPgColumn) =>
  sql`${status} in (${sql.raw(ACTIVE_SESSION_TURN_STATUSES.map((value) => `'${value}'`).join(", "))})`;

export const sessionTurns = v2.table(
  "session_turns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").notNull(),
    // Copy of space_sessions.space_id (Sessions never change Space) so Space-wide feeds read one index range.
    spaceId: uuid("space_id"),
    userUuid: varchar("user_uuid", { length: 255 }),
    sequence: integer("sequence").notNull(),
    executionKind: varchar("execution_kind", { length: 32 }).$type<SessionTurnExecutionKind>().notNull().default("agent"),
    status: varchar("status", { length: 20 }).$type<SessionTurnStatus>().notNull().default("queued"),
    intent: varchar("intent", { length: 20 }).$type<SessionTurnIntent>().notNull().default("steer"),
    userContent: jsonb("user_content").notNull().$type<ContentBlock[]>(),
    userText: text("user_text"),
    assistantContent: jsonb("assistant_content").$type<ContentBlock[] | null>(),
    assistantText: text("assistant_text"),
    provider: varchar("provider", { length: 100 }),
    model: varchar("model", { length: 255 }),
    stopReason: varchar("stop_reason", { length: 50 }),
    errorMessage: text("error_message"),
    finalUsage: jsonb("final_usage").$type<import("@cohub/protocol/core").Usage | null>(),
    totalUsage: jsonb("total_usage").$type<import("@cohub/protocol/core").Usage | null>(),
    summary: jsonb("summary").$type<SessionTurnSummary | null>(),
    intermediateIndex: jsonb("intermediate_index").$type<SessionTurnIntermediateIndex | null>(),
    intermediateSummary: jsonb("intermediate_summary").$type<SessionTurnIntermediateSummary | null>(),
    harnessIndex: jsonb("harness_index").$type<HarnessArchiveIndex | null>(),
    meta: jsonb("meta"),
    stats: jsonb("stats").$type<TurnStatsRecord | null>(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    sessionIdx: index("v2_idx_session_turns_session_id").on(table.sessionId),
    activeIdx: index("v2_idx_session_turns_active").on(table.sessionId, table.sequence).where(sessionTurnIsActive(table.status)),
    spaceActiveIdx: index("v2_idx_session_turns_space_active").on(table.spaceId).where(sessionTurnIsActive(table.status)),
    suspendedIdx: index("v2_idx_session_turns_suspended").on(table.sessionId).where(sql`${table.status} = 'suspended'`),
    sessionSequenceUniqueIdx: uniqueIndex("v2_uq_session_turns_session_sequence").on(
      table.sessionId,
      table.sequence,
    ),
    userUuidIdx: index("v2_idx_session_turns_user_uuid").on(table.userUuid),
    directGenerationClientMessageUniqueIdx: uniqueIndex("v2_uq_session_turns_direct_generation_client_message").on(
      table.sessionId,
      table.userUuid,
      sql`(${table.meta}->>'clientMessageId')`,
    ).where(sql`${table.executionKind} = 'direct_generation' and ${table.meta}->>'clientMessageId' is not null`),
    systemPromptIdx: index("v2_idx_session_turns_system_prompt").on(table.sessionId, table.sequence).where(sql`${table.executionKind} = 'system_prompt'`),
    directGenerationBarrierIdx: index("v2_idx_session_turns_direct_generation_barrier").on(table.sessionId, table.sequence, table.status).where(sql`${table.executionKind} = 'direct_generation'`),
    // Predicates must match createRequestedTurnMetaReader's filter, or the planner falls back to scanning every Turn.
    requestedThinkingLevelIdx: index("v2_idx_session_turns_requested_thinking_level").on(table.sessionId, table.sequence).where(sql`(${table.meta}->>'requestedThinkingLevel') is not null`),
    requestedContextWindowIdx: index("v2_idx_session_turns_requested_context_window").on(table.sessionId, table.sequence).where(sql`(${table.meta}->>'requestedContextWindow') is not null`),
    createdAtIdx: index("v2_idx_session_turns_created_at").on(table.createdAt),
    spaceCreatedAtIdx: index("v2_idx_session_turns_space_created_at").on(table.spaceId, table.createdAt.desc().nullsFirst(), table.id.desc().nullsFirst()),
    userTextSearchIdx: index("v2_idx_session_turns_user_text_trgm").using("gin", table.userText.op("gin_trgm_ops")),
  }),
);

export const sessionMessages = v2.table(
  "session_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").notNull(),
    turnId: uuid("turn_id"),
    role: varchar("role", { length: 20 }).notNull(),
    content: jsonb("content").notNull().$type<ContentBlock[]>(),
    text: text("text"),
    provider: varchar("provider", { length: 100 }),
    model: varchar("model", { length: 255 }),
    stopReason: varchar("stop_reason", { length: 50 }),
    errorMessage: text("error_message"),
    sequence: integer("sequence").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 255 }),
    usage: jsonb("usage").$type<import("@cohub/protocol/core").Usage | null>(),
    meta: jsonb("meta"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    usageAggregatedAt: timestamp("usage_aggregated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    sessionIdx: index("v2_idx_session_messages_session_id").on(table.sessionId),
    turnSequenceIdx: index("v2_idx_session_messages_turn_sequence")
      .on(table.turnId, table.sequence)
      .where(sql`${table.turnId} is not null`),
    // Only compaction summaries are system messages; context loads start from the latest one.
    compactionIdx: index("v2_idx_session_messages_compaction").on(table.sessionId).where(sql`${table.role} = 'system'`),
    sessionSequenceUniqueIdx: uniqueIndex("v2_uq_session_messages_session_sequence").on(
      table.sessionId,
      table.sequence,
    ),
    idempotencyKeyUniqueIdx: uniqueIndex("v2_uq_session_messages_session_id_idempotency_key").on(
      table.sessionId,
      table.idempotencyKey,
    ),
  }),
);

/** Legacy, read-only: superseded by `model_usage_stats_hourly`; kept as the only copy of its history. */
export const tokenUsageStatsHourly = v2.table(
  "token_usage_stats_hourly",
  {
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    userId: varchar("user_id", { length: 255 }),
    spaceId: uuid("space_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    harness: varchar("harness", { length: 32 }).notNull().default("cohub"),
    credential: varchar("credential", { length: 16 }).notNull().default("platform"),
    provider: varchar("provider", { length: 100 }),
    host: varchar("host", { length: 255 }),
    model: varchar("model", { length: 255 }),
    requestCount: integer("request_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    costInput: numeric("cost_input", { precision: 18, scale: 8 }).notNull().default("0"),
    costOutput: numeric("cost_output", { precision: 18, scale: 8 }).notNull().default("0"),
    costCacheRead: numeric("cost_cache_read", { precision: 18, scale: 8 }).notNull().default("0"),
    costCacheWrite: numeric("cost_cache_write", { precision: 18, scale: 8 }).notNull().default("0"),
    costTotal: numeric("cost_total", { precision: 18, scale: 8 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    dims: unique("v2_uq_token_usage_stats_hourly_dims").on(
      table.bucketStartAt,
      table.userId,
      table.spaceId,
      table.sessionId,
      table.harness,
      table.credential,
      table.provider,
      table.host,
      table.model,
    ).nullsNotDistinct(),
    credentialCheck: check("v2_chk_token_usage_stats_hourly_credential", sql`${table.credential} in ('platform', 'user')`),
    bucketIdx: index("v2_idx_token_usage_stats_hourly_bucket").on(table.bucketStartAt),
    userBucketIdx: index("v2_idx_token_usage_stats_hourly_user_bucket").on(table.userId, table.bucketStartAt),
    spaceBucketIdx: index("v2_idx_token_usage_stats_hourly_space_bucket").on(table.spaceId, table.bucketStartAt),
    sessionBucketIdx: index("v2_idx_token_usage_stats_hourly_session_bucket").on(table.sessionId, table.bucketStartAt),
    providerModelBucketIdx: index("v2_idx_token_usage_stats_hourly_provider_model_bucket").on(table.provider, table.model, table.bucketStartAt),
  }),
);

/**
 * Legacy, read-only: superseded by `model_usage_stats_hourly`; kept as the only copy of its history.
 *
 * Hourly multimodal generation usage rollups.
 * Mirrors token_usage_stats_hourly shape for trending / usage aggregation, but
 * dimensions on usageType instead of token breakdowns.
 *
 * Dimension notes:
 * - `sessionId` uses the zero UUID when a generation has no session context.
 * - `userId` / `provider` / `model` are NOT NULL with sentinels so the unique
 *   index and ON CONFLICT upserts stay reliable (Postgres NULLs are not equal).
 * - `provider` stores the generation **adapter type** (e.g. `openai.images`),
 *   not an LLM provider id — multimodal routing has no separate provider field.
 */
export const generationUsageStatsHourly = v2.table(
  "generation_usage_stats_hourly",
  {
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    spaceId: uuid("space_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    usageType: varchar("usage_type", { length: 100 }).notNull(),
    /** Generation adapter type, e.g. `openai.images` / `ark.videoGenerations`. */
    provider: varchar("provider", { length: 100 }).notNull(),
    model: varchar("model", { length: 255 }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    costTotal: numeric("cost_total", { precision: 18, scale: 8 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    pk: uniqueIndex("v2_uq_generation_usage_stats_hourly_bucket_dims").on(
      table.bucketStartAt,
      table.userId,
      table.spaceId,
      table.sessionId,
      table.usageType,
      table.provider,
      table.model,
    ),
    bucketIdx: index("v2_idx_generation_usage_stats_hourly_bucket").on(table.bucketStartAt),
    userBucketIdx: index("v2_idx_generation_usage_stats_hourly_user_bucket").on(table.userId, table.bucketStartAt),
    spaceBucketIdx: index("v2_idx_generation_usage_stats_hourly_space_bucket").on(table.spaceId, table.bucketStartAt),
    sessionBucketIdx: index("v2_idx_generation_usage_stats_hourly_session_bucket").on(table.sessionId, table.bucketStartAt),
    usageTypeBucketIdx: index("v2_idx_generation_usage_stats_hourly_usage_type_bucket").on(table.usageType, table.bucketStartAt),
    providerModelBucketIdx: index("v2_idx_generation_usage_stats_hourly_provider_model_bucket").on(table.provider, table.model, table.bucketStartAt),
  }),
);

/** See docs/model-usage.md. */
export const modelUsageStatsHourly = v2.table(
  "model_usage_stats_hourly",
  {
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    spaceId: uuid("space_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    operation: varchar("operation", { length: 32 }).notNull(),
    modelCategory: varchar("model_category", { length: 32 }).notNull(),
    harness: varchar("harness", { length: 32 }).notNull(),
    credential: varchar("credential", { length: 16 }).notNull(),
    provider: varchar("provider", { length: 100 }).notNull(),
    host: varchar("host", { length: 255 }).notNull(),
    model: varchar("model", { length: 255 }).notNull(),
    attributionKind: varchar("attribution_kind", { length: 16 }).notNull(),
    attributionId: varchar("attribution_id", { length: 512 }).notNull(),
    attributionVersionId: varchar("attribution_version_id", { length: 64 }).notNull(),
    dimsKey: uuid("dims_key").notNull().generatedAlwaysAs(sql`md5(
      "user_id" || chr(31) || "space_id"::text || chr(31) || "session_id"::text || chr(31) ||
      "operation" || chr(31) || "model_category" || chr(31) || "harness" || chr(31) ||
      "credential" || chr(31) || "provider" || chr(31) || "host" || chr(31) || "model" || chr(31) ||
      "attribution_kind" || chr(31) || "attribution_id" || chr(31) || "attribution_version_id"
    )::uuid`),
    requestCount: integer("request_count").notNull().default(0),
    successCount: integer("success_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull().default(0),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull().default(0),
    cacheReadTokens: bigint("cache_read_tokens", { mode: "number" }).notNull().default(0),
    cacheWriteTokens: bigint("cache_write_tokens", { mode: "number" }).notNull().default(0),
    totalTokens: bigint("total_tokens", { mode: "number" }).notNull().default(0),
    mediaCount: integer("media_count").notNull().default(0),
    costInputUsd: numeric("cost_input_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    costOutputUsd: numeric("cost_output_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    costCacheReadUsd: numeric("cost_cache_read_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    costCacheWriteUsd: numeric("cost_cache_write_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    costTotalUsd: numeric("cost_total_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    chargedPersonalUsd: numeric("charged_personal_usd", { precision: 18, scale: 8 }),
    chargedWalletUsd: numeric("charged_wallet_usd", { precision: 18, scale: 8 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    dims: uniqueIndex("v2_uq_model_usage_stats_hourly_dims").on(table.bucketStartAt, table.dimsKey),
    bucketIdx: index("v2_idx_model_usage_stats_hourly_bucket").on(table.bucketStartAt),
    userBucketIdx: index("v2_idx_model_usage_stats_hourly_user_bucket").on(table.userId, table.bucketStartAt),
    spaceBucketIdx: index("v2_idx_model_usage_stats_hourly_space_bucket").on(table.spaceId, table.bucketStartAt),
    sessionBucketIdx: index("v2_idx_model_usage_stats_hourly_session_bucket").on(table.sessionId, table.bucketStartAt),
    providerModelBucketIdx: index("v2_idx_model_usage_stats_hourly_provider_model_bucket").on(table.provider, table.model, table.bucketStartAt),
    attributionBucketIdx: index("v2_idx_model_usage_stats_hourly_attribution_bucket")
      .on(table.attributionKind, table.attributionId, table.bucketStartAt)
      .where(sql`${table.attributionKind} <> 'none'`),
  }),
);

export const modelUsageBackfills = v2.table(
  "model_usage_backfills",
  {
    source: varchar("source", { length: 32 }).notNull(),
    bucketStartAt: timestamp("bucket_start_at", { withTimezone: true }).notNull(),
    rebuiltGroups: integer("rebuilt_groups").notNull(),
    copiedGroups: integer("copied_groups").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.source, table.bucketStartAt] }),
  }),
);

export const gatewayLogs = v2.table(
  "gateway_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    direction: varchar("direction", { length: 10 }).notNull(),
    provider: varchar("provider", { length: 50 }).notNull(),
    channelId: uuid("channel_id"),
    externalChatId: varchar("external_chat_id", { length: 255 }),
    rawPayload: jsonb("raw_payload").notNull(),
    normalizedPayload: jsonb("normalized_payload"),
    status: varchar("status", { length: 20 }).default("success"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    channelIdx: index("v2_idx_gateway_logs_channel").on(table.channelId),
    directionIdx: index("v2_idx_gateway_logs_direction").on(table.direction),
    createdIdx: index("v2_idx_gateway_logs_created").on(table.createdAt),
  }),
);

export const referralCodes = v2.table(
  "referral_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    code: varchar("code", { length: 32 }).notNull(),
    status: varchar("status", { length: 20 }).$type<ReferralCodeStatus>().notNull().default("active"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    codeUniqueIdx: uniqueIndex("v2_uq_referral_codes_code").on(table.code),
    activeUserUniqueIdx: uniqueIndex("v2_uq_referral_codes_active_user")
      .on(table.userId)
      .where(sql`${table.status} = 'active'`),
    userIdx: index("v2_idx_referral_codes_user").on(table.userId),
  }),
);

export const referrals = v2.table(
  "referrals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    referralCodeId: uuid("referral_code_id").notNull(),
    inviterUserId: varchar("inviter_user_id", { length: 255 }).notNull(),
    inviteeUserId: varchar("invitee_user_id", { length: 255 }).notNull(),
    status: varchar("status", { length: 20 }).$type<ReferralStatus>().notNull().default("pending"),
    quotaCycle: integer("quota_cycle"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
    rewardedAt: timestamp("rewarded_at", { withTimezone: true }),
    inviterRewardedAt: timestamp("inviter_rewarded_at", { withTimezone: true }),
    inviteeRewardedAt: timestamp("invitee_rewarded_at", { withTimezone: true }),
    inviterRewardAmountUsd: numeric("inviter_reward_amount_usd", { precision: 12, scale: 8 }).notNull(),
    inviteeRewardAmountUsd: numeric("invitee_reward_amount_usd", { precision: 12, scale: 8 }).notNull(),
    rewardError: text("reward_error"),
    rewardAttemptedAt: timestamp("reward_attempted_at", { withTimezone: true }),
    rewardLeaseToken: varchar("reward_lease_token", { length: 64 }),
    rewardLeaseExpiresAt: timestamp("reward_lease_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    inviteeUniqueIdx: uniqueIndex("v2_uq_referrals_invitee").on(table.inviteeUserId),
    inviterIdx: index("v2_idx_referrals_inviter").on(table.inviterUserId),
    pendingExpiryIdx: index("v2_idx_referrals_pending_expiry")
      .on(table.expiresAt)
      .where(sql`${table.status} = 'pending'`),
    codeIdx: index("v2_idx_referrals_code").on(table.referralCodeId),
    qualifiedRetryIdx: index("v2_idx_referrals_qualified_retry")
      .on(table.rewardAttemptedAt)
      .where(sql`${table.status} = 'qualified'`),
  }),
);

export const spaceMembers = v2.table(
  "space_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    role: varchar("role", { length: 20 }).$type<SpaceRole>().notNull(),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    updatedBy: varchar("updated_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    uniqueSpaceUserIdx: uniqueIndex("v2_uq_space_members_space_user").on(
      table.spaceId,
      table.userId,
    ),
    spaceIdx: index("v2_idx_space_members_space").on(table.spaceId),
    userJoinedIdx: index("v2_idx_space_members_user_joined").on(table.userId, table.createdAt.desc(), table.spaceId.desc()),
    userSpaceIdx: index("v2_idx_space_members_user_space").on(table.userId, table.spaceId),
    spaceRoleIdx: index("v2_idx_space_members_space_role").on(table.spaceId, table.role),
  }),
);

export const spaceInvitations = v2.table(
  "space_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    token: varchar("token", { length: 64 }).notNull(),
    role: varchar("role", { length: 20 }).$type<SpaceRole>().notNull(),
    maxUses: integer("max_uses").notNull().default(0),
    useCount: integer("use_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: varchar("revoked_by", { length: 255 }),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenUniqueIdx: uniqueIndex("v2_uq_space_invitations_token").on(table.token),
    spaceCreatedIdx: index("v2_idx_space_invitations_space_created").on(table.spaceId, table.createdAt.desc(), table.id.desc()),
    roleCheck: check("v2_chk_space_invitations_role", sql`${table.role} in ('host', 'builder', 'guest')`),
    usesCheck: check("v2_chk_space_invitations_uses", sql`${table.maxUses} >= 0 and ${table.useCount} >= 0`),
  }),
);

export const spaceInvitationRedemptions = v2.table(
  "space_invitation_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invitationId: uuid("invitation_id").notNull(),
    spaceId: uuid("space_id").notNull(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    previousRole: varchar("previous_role", { length: 20 }).$type<SpaceRole>(),
    role: varchar("role", { length: 20 }).$type<SpaceRole>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    invitationIdx: index("v2_idx_space_invitation_redemptions_invitation").on(table.invitationId, table.createdAt.desc()),
    spaceUserIdx: index("v2_idx_space_invitation_redemptions_space_user").on(table.spaceId, table.userId),
  }),
);

export const accessPolicies = v2.table(
  "access_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    resourceType: varchar("resource_type", { length: 20 }).$type<AccessPolicyResourceType>().notNull(),
    resourceId: uuid("resource_id").notNull(),
    signedInUserRole: varchar("signed_in_user_role", { length: 20 }).$type<SpaceRole | null>(),
    anonymousUserRole: varchar("anonymous_user_role", { length: 20 }).$type<SpaceRole | null>(),
    createdBy: varchar("created_by", { length: 255 }).notNull(),
    updatedBy: varchar("updated_by", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    uniqueResourceIdx: uniqueIndex("v2_uq_access_policies_resource").on(
      table.resourceType,
      table.resourceId,
    ),
    resourceIdx: index("v2_idx_access_policies_resource").on(table.resourceType, table.resourceId),
  }),
);

export const labels = v2.table(
  "labels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scopeType: varchar("scope_type", { length: 30 }).notNull(),
    scopeId: text("scope_id").notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    parentId: uuid("parent_id"),
    depth: integer("depth").notNull().default(0),
    source: varchar("source", { length: 30 }).notNull().default("user"),
    systemKey: varchar("system_key", { length: 120 }),
    rank: integer("rank").notNull().default(0),
    createdBy: varchar("created_by", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    scopeRankIdx: index("v2_idx_labels_scope_rank").on(
      table.scopeType,
      table.scopeId,
      table.rank,
    ),
    scopeParentIdx: index("v2_idx_labels_scope_parent").on(
      table.scopeType,
      table.scopeId,
      table.parentId,
    ),
    siblingNameUniqueIdx: uniqueIndex("v2_uq_labels_scope_parent_name").on(
      table.scopeType,
      table.scopeId,
      sql`coalesce(${table.parentId}::text, '')`,
      sql`lower(${table.name})`,
    ),
    systemKeyUniqueIdx: uniqueIndex("v2_uq_labels_scope_system_key").on(
      table.scopeType,
      table.scopeId,
      table.systemKey,
    ),
    depthCheck: check("v2_chk_labels_depth", sql`${table.depth} in (0, 1)`),
  }),
);

export const labelAssignments = v2.table(
  "label_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    labelId: uuid("label_id").notNull(),
    scopeType: varchar("scope_type", { length: 30 }).notNull(),
    scopeId: text("scope_id").notNull(),
    resourceType: varchar("resource_type", { length: 30 }).notNull(),
    resourceRef: text("resource_ref").notNull(),
    rank: integer("rank"),
    source: varchar("source", { length: 30 }).notNull().default("user"),
    createdBy: varchar("created_by", { length: 255 }),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    uniqueLabelResourceIdx: uniqueIndex("v2_uq_label_assignments_label_resource").on(
      table.labelId,
      table.resourceType,
      table.resourceRef,
    ),
    labelRankIdx: index("v2_idx_label_assignments_label_rank").on(
      table.labelId,
      table.rank,
    ),
    scopeResourceIdx: index("v2_idx_label_assignments_scope_resource").on(
      table.scopeType,
      table.scopeId,
      table.resourceType,
      table.resourceRef,
    ),
    scopeLabelIdx: index("v2_idx_label_assignments_scope_label").on(
      table.scopeType,
      table.scopeId,
      table.labelId,
    ),
    sessionLabelResourceIdx: index("v2_idx_label_assignments_session_label_resource").on(
      table.labelId,
      table.resourceRef,
    ).where(sql`${table.resourceType} = 'session'`),
    resourceLabelIdx: index("v2_idx_label_assignments_resource_label").on(
      table.resourceType,
      table.resourceRef,
      table.labelId,
    ),
    resourceRefSearchIdx: index("v2_idx_label_assignments_resource_ref_trgm").using("gin", table.resourceRef.op("gin_trgm_ops")),
  }),
);

export const resourceLikeCounts = v2.table(
  "resource_like_counts",
  {
    resourceType: varchar("resource_type", { length: 20 }).notNull(),
    resourceId: uuid("resource_id").notNull(),
    likeCount: bigint("like_count", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ name: "v2_pk_resource_like_counts", columns: [table.resourceType, table.resourceId] }),
    resourceTypeCheck: check("v2_chk_resource_like_counts_resource_type", sql`${table.resourceType} in ('app')`),
    likeCountCheck: check("v2_chk_resource_like_counts_like_count", sql`${table.likeCount} >= 0`),
  }),
);

export const cronJobs = v2.table(
  "cron_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userUuid: varchar("user_uuid", { length: 255 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    taskType: varchar("task_type", { length: 100 }).notNull(),
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    cronExpression: varchar("cron_expression", { length: 100 }).notNull(),
    timezone: varchar("timezone", { length: 50 }).notNull().default("Asia/Shanghai"),
    bullJobKey: varchar("bull_job_key", { length: 500 }).notNull(),
    spaceId: uuid("space_id"),
    sessionId: uuid("session_id"),
    enabled: boolean("enabled").notNull().default(true),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    userIdx: index("v2_idx_cron_jobs_user_uuid").on(table.userUuid),
    spaceIdx: index("v2_idx_cron_jobs_space_id").on(table.spaceId),
    enabledIdx: index("v2_idx_cron_jobs_enabled").on(table.enabled),
    createdAtIdx: index("v2_idx_cron_jobs_created_at").on(table.createdAt),
  }),
);

export const taskRuns = v2.table(
  "task_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: varchar("job_id", { length: 255 }).notNull(),
    cronJobId: uuid("cron_job_id"),
    taskType: varchar("task_type", { length: 100 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    payload: jsonb("payload").notNull().$type<TaskPayload>(),
    result: jsonb("result"),
    errorMessage: text("error_message"),
    attemptCount: integer("attempt_count").notNull().default(0),
    spaceId: uuid("space_id"),
    sessionId: uuid("session_id"),
    turnId: uuid("turn_id"),
    userUuid: varchar("user_uuid", { length: 255 }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => ({
    jobIdUniqueIdx: uniqueIndex("v2_uq_task_runs_job_id").on(table.jobId),
    cronJobCreatedIdx: index("v2_idx_task_runs_cron_job_created").on(table.cronJobId, table.createdAt, table.id),
    spaceIdx: index("v2_idx_task_runs_space_id").on(table.spaceId),
    sessionIdx: index("v2_idx_task_runs_session_id").on(table.sessionId),
    turnIdx: index("v2_idx_task_runs_turn_id").on(table.turnId),
    sessionTurnIdx: index("v2_idx_task_runs_session_turn").on(table.sessionId, table.turnId),
    userIdx: index("v2_idx_task_runs_user_uuid").on(table.userUuid),
    statusIdx: index("v2_idx_task_runs_status").on(table.status),
    taskTypeIdx: index("v2_idx_task_runs_task_type").on(table.taskType),
    spaceSessionTypeStatusCreatedIdx: index("v2_idx_task_runs_space_session_type_status_created").on(
      table.spaceId,
      table.sessionId,
      table.taskType,
      table.status,
      table.createdAt,
      table.id,
    ),
    userSessionTypeStatusCreatedIdx: index("v2_idx_task_runs_user_session_type_status_created").on(
      table.userUuid,
      table.sessionId,
      table.taskType,
      table.status,
      table.createdAt,
      table.id,
    ),
    generationSpaceSessionCreatedIdx: index("v2_idx_task_runs_generation_space_session_created")
      .on(table.spaceId, table.sessionId, table.createdAt, table.id)
      .where(sql`${table.taskType} = 'generation'`),
    generationSpaceCreatedIdx: index("v2_idx_task_runs_generation_space_created")
      .on(table.spaceId, table.createdAt, table.id)
      .where(sql`${table.taskType} = 'generation'`),
    generationUserCreatedIdx: index("v2_idx_task_runs_generation_user_created")
      .on(table.userUuid, table.createdAt, table.id)
      .where(sql`${table.taskType} = 'generation'`),
    cronJobStatusCreatedIdx: index("v2_idx_task_runs_cron_job_status_created").on(
      table.cronJobId,
      table.status,
      table.createdAt,
      table.id,
    ),
    createdAtIdx: index("v2_idx_task_runs_created_at").on(table.createdAt),
    scheduledAtIdx: index("v2_idx_task_runs_scheduled_at").on(table.scheduledAt),
  }),
);

/**
 * Unified index of references between resources — the raw material behind
 * relationship stats (collaboration networks, lineage, influence, file heat).
 *
 * The table is a directed graph of edges. Each row is a distinct reference
 * observed from a source resource to a target resource. Content references
 * (mention / tool_call / file_*) are sourced at `turn` granularity for maximum
 * precision; structural references (fork / mod) are sourced at the resource
 * that owns the event. `count` records how many times the edge appeared within
 * its source; cross-source totals are derived at query time via SUM/COUNT.
 *
 * `sourceSpaceId` / `sourceSessionId` denormalize the source's ancestry so a
 * single edge can be rolled up at turn, session, or space granularity without
 * extra joins. Targets carry their space inline (file targets encode it in
 * `targetId` as `{spaceId}:{path}`), so no target ancestry columns are needed.
 *
 * Source tables (session_turns, session_forks, checkpoints, space_mods, ...)
 * remain the sole source of truth. This table is a rebuildable index: written
 * by non-blocking async double-writes at each behavior point and fully
 * reconstructable by a backfill scan at any time.
 */
export const resourceReferences = v2.table(
  "resource_references",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: varchar("kind", { length: 30 }).$type<ReferenceKind>().notNull(),
    /** Source endpoint. `turn` for content refs; the owning resource for structural refs. */
    sourceType: varchar("source_type", { length: 20 }).$type<ReferenceResourceType>().notNull(),
    sourceId: text("source_id").notNull(),
    targetType: varchar("target_type", { length: 20 }).$type<ReferenceResourceType>().notNull(),
    /** Target endpoint. File targets encode their space as `{spaceId}:{absPath}`. */
    targetId: text("target_id").notNull(),
    /** Source's owning space, for authorization and space-level rollups. */
    sourceSpaceId: uuid("source_space_id").notNull(),
    /** Source's owning session, for session-level rollups; null for space/checkpoint sources. */
    sourceSessionId: uuid("source_session_id"),
    /** Times this edge appeared within its source (usually 1). */
    count: integer("count").notNull().default(1),
    /** Denormalized context: mention label, tool name, fork anchor, raw path, etc. */
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Edge identity. Every column is non-null, so no nullsNotDistinct is needed.
    uniqueReference: unique("v2_uq_resource_references_identity").on(
      table.kind,
      table.sourceType,
      table.sourceId,
      table.targetType,
      table.targetId,
    ),
    // "Who references me" reverse lookup (influence / dependents / file heat).
    targetIdx: index("v2_idx_resource_references_target").on(
      table.targetType,
      table.targetId,
      table.kind,
    ),
    // "What does this source reference" forward lookup (turn/session/space precision).
    sourceIdx: index("v2_idx_resource_references_source").on(
      table.sourceType,
      table.sourceId,
      table.kind,
    ),
    // Space-level aggregation and time trends.
    spaceKindIdx: index("v2_idx_resource_references_space_kind").on(
      table.sourceSpaceId,
      table.kind,
      table.updatedAt,
    ),
    // Session-level rollups.
    sessionKindIdx: index("v2_idx_resource_references_session_kind").on(
      table.sourceSessionId,
      table.kind,
    ),
  }),
);

export const inboxItems = v2.table(
  "inbox_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipientId: varchar("recipient_id", { length: 255 }).notNull(),
    kind: varchar("kind", { length: 40 }).$type<NotificationKind>().notNull(),
    groupKey: text("group_key").notNull(),
    spaceId: uuid("space_id"),
    sessionId: uuid("session_id"),
    turnId: uuid("turn_id"),
    actorIds: text("actor_ids").array().notNull().default(sql`'{}'::text[]`),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    count: integer("count").notNull().default(1),
    revision: integer("revision").notNull().default(1),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    recipientGroupUniqueIdx: uniqueIndex("v2_uq_inbox_items_recipient_group").on(table.recipientId, table.groupKey),
    recipientUpdatedIdx: index("v2_idx_inbox_items_recipient_updated").on(table.recipientId, table.updatedAt.desc(), table.id.desc()),
    recipientUnreadIdx: index("v2_idx_inbox_items_recipient_unread")
      .on(table.recipientId, table.updatedAt.desc(), table.id.desc())
      .where(sql`${table.readAt} is null`),
    recipientSessionUnreadIdx: index("v2_idx_inbox_items_recipient_session_unread")
      .on(table.recipientId, table.sessionId)
      .where(sql`${table.readAt} is null and ${table.sessionId} is not null`),
  }),
);

export const sessionAsks = v2.table(
  "session_asks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spaceId: uuid("space_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    turnId: uuid("turn_id"),
    toolCallId: varchar("tool_call_id", { length: 255 }),
    submissionId: varchar("submission_id", { length: 255 }),
    requestSource: jsonb("request_source").$type<import("@cohub/protocol/provenance").RequestSource | null>(),
    initiator: varchar("initiator", { length: 20 }).$type<import("@cohub/protocol").SessionInitiator>().notNull(),
    trigger: jsonb("trigger").$type<{ event: string; path: string; scope: "space" | "platform" } | null>(),
    requestedBy: varchar("requested_by", { length: 255 }).notNull(),
    answererId: varchar("answerer_id", { length: 255 }).notNull(),
    title: text("title"),
    state: jsonb("state").$type<import("@cohub/protocol").DecisionState | null>(),
    questions: jsonb("questions").$type<Record<string, import("@cohub/protocol").DecisionQuestion>>().notNull(),
    status: varchar("status", { length: 20 }).$type<import("@cohub/protocol").AskStatus>().notNull().default("pending"),
    answers: jsonb("answers").$type<Record<string, import("@cohub/protocol").AskAnswer> | null>(),
    answeredBy: varchar("answered_by", { length: 255 }),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    cancelledBy: varchar("cancelled_by", { length: 255 }),
    cancelReason: varchar("cancel_reason", { length: 20 }).$type<import("@cohub/protocol").AskCancelReason | null>(),
    subject: jsonb("subject").$type<{ kind: "generation"; quoteUsd: number | null } | null>(),
    subjectDigest: varchar("subject_digest", { length: 64 }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    consumedBy: varchar("consumed_by", { length: 255 }),
    continuation: varchar("continuation", { length: 20 }).$type<import("@cohub/protocol").AskContinuation>().notNull(),
    continuationStatus: varchar("continuation_status", { length: 20 }).$type<import("@cohub/protocol").AskContinuationStatus | null>(),
    continuationTurnId: uuid("continuation_turn_id"),
    continuationError: text("continuation_error"),
    continuationAttempts: integer("continuation_attempts").notNull().default(0),
    heldKind: varchar("held_kind", { length: 20 }).$type<"prompt" | null>(),
    heldPayload: jsonb("held_payload").$type<Record<string, unknown> | null>(),
    heldResume: jsonb("held_resume").$type<Record<string, unknown> | null>(),
    heldPurgedAt: timestamp("held_purged_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sessionPendingIdx: index("v2_idx_session_asks_session_pending").on(table.sessionId, table.createdAt).where(sql`${table.status} = 'pending'`),
    sessionCreatedIdx: index("v2_idx_session_asks_session_created").on(table.sessionId, table.createdAt.desc()),
    pendingExpiryIdx: index("v2_idx_session_asks_pending_expiry").on(table.expiresAt).where(sql`${table.status} = 'pending' and ${table.expiresAt} is not null`),
    turnCallIdx: uniqueIndex("v2_uidx_session_asks_turn_call").on(table.turnId, table.toolCallId).where(sql`${table.continuation} in ('suspend', 'live')`),
    openPermitIdx: index("v2_idx_session_asks_open_permit").on(table.sessionId, table.subjectDigest).where(sql`${table.subjectDigest} is not null and ${table.consumedAt} is null`),
    continuationPendingIdx: index("v2_idx_session_asks_continuation_pending").on(table.updatedAt).where(sql`${table.continuationStatus} = 'pending'`),
    stalledIdx: index("v2_idx_session_asks_stalled").on(table.sessionId).where(sql`${table.continuationStatus} in ('blocked', 'failed')`),
    pendingSubmissionIdx: uniqueIndex("v2_uidx_session_asks_pending_submission").on(table.sessionId, table.submissionId).where(sql`${table.status} = 'pending' and ${table.submissionId} is not null`),
    heldPurgeIdx: index("v2_idx_session_asks_held_purge").on(table.updatedAt).where(sql`${table.heldPayload} is not null and ${table.status} <> 'pending'`),
  }),
);

export const notificationPreferences = v2.table(
  "notification_preferences",
  {
    userId: varchar("user_id", { length: 255 }).notNull(),
    scopeType: varchar("scope_type", { length: 16 }).$type<"global" | "space" | "session">().notNull(),
    scopeId: text("scope_id").notNull().default(""),
    kind: varchar("kind", { length: 40 }).$type<NotificationKind>().notNull(),
    channels: jsonb("channels").$type<Partial<NotificationChannelSettings>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ name: "v2_pk_notification_preferences", columns: [table.userId, table.scopeType, table.scopeId, table.kind] }),
    scopeTypeCheck: check("v2_chk_notification_preferences_scope_type", sql`${table.scopeType} in ('global', 'space', 'session')`),
  }),
);

export const pushTargets = v2.table(
  "push_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    deviceId: varchar("device_id", { length: 64 }).notNull(),
    transport: varchar("transport", { length: 16 }).$type<PushTransport>().notNull(),
    token: text("token").notNull(),
    keys: jsonb("keys").$type<{ p256dh: string; auth: string } | null>(),
    locale: varchar("locale", { length: 16 }),
    failureCount: integer("failure_count").notNull().default(0),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    transportTokenUniqueIdx: uniqueIndex("v2_uq_push_targets_transport_token").on(table.transport, table.token),
    userActiveIdx: index("v2_idx_push_targets_user_active").on(table.userId).where(sql`${table.disabledAt} is null`),
    transportCheck: check("v2_chk_push_targets_transport", sql`${table.transport} in ('webpush', 'fcm', 'apns')`),
  }),
);

/** A model provider a user connected with their own subscription. `secret` is the sealed OAuth credential. */
export const byokProviders = v2.table(
  "byok_providers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    name: varchar("name", { length: 32 }).notNull(),
    kind: varchar("kind", { length: 32 }).$type<ByokProviderKind>().notNull(),
    account: text("account"),
    plan: varchar("plan", { length: 32 }),
    secret: text("secret").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    status: varchar("status", { length: 16 }).$type<ByokProviderStatus>().notNull().default("active"),
    error: text("error"),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    /** Hash of the refresh token a refresh was sent with; cleared when its outcome is stored. */
    refreshClaim: varchar("refresh_claim", { length: 64 }),
    refreshClaimedAt: timestamp("refresh_claimed_at", { withTimezone: true }),
    /** Models the account offers, as last discovered; null until the first discovery. */
    models: jsonb("models").$type<string[]>(),
    modelsSyncedAt: timestamp("models_synced_at", { withTimezone: true }),
    limits: jsonb("limits").$type<UsageLimits>(),
    limitsSyncedAt: timestamp("limits_synced_at", { withTimezone: true }),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userNameUniqueIdx: uniqueIndex("v2_uq_byok_providers_user_name").on(table.userId, table.name),
    activeExpiresIdx: index("v2_idx_byok_providers_active_expires").on(table.expiresAt).where(sql`${table.status} = 'active'`),
    statusCheck: check("v2_chk_byok_providers_status", sql`${table.status} in ('active', 'needs_reauth')`),
  }),
);

/** Users a BYOK provider is shared with. They use it as `<owner username>/<name>` without seeing its credential. */
export const byokProviderGrants = v2.table(
  "byok_provider_grants",
  {
    providerId: uuid("provider_id").notNull(),
    granteeId: varchar("grantee_id", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ name: "v2_pk_byok_provider_grants", columns: [table.providerId, table.granteeId] }),
    granteeIdx: index("v2_idx_byok_provider_grants_grantee").on(table.granteeId),
  }),
);

/** A computer a user paired with Cohub; its sandboxd serves Spaces from its folders through the relay. */
export const machines = v2.table(
  "machines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    name: varchar("name", { length: 63 }).notNull(),
    hostname: varchar("hostname", { length: 255 }).notNull(),
    os: varchar("os", { length: 32 }).notNull(),
    arch: varchar("arch", { length: 32 }).notNull(),
    version: varchar("version", { length: 64 }),
    /** SHA-256 of the machine's credential; the credential itself stays on the machine. */
    credentialHash: varchar("credential_hash", { length: 64 }).notNull(),
    /** The relay connection serving it now; null while offline. */
    connectionId: varchar("connection_id", { length: 64 }),
    /** The sandboxd process behind that connection: only it may claim or lose runs. */
    instanceId: varchar("instance_id", { length: 64 }),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userNameUniqueIdx: uniqueIndex("v2_uq_machines_user_name").on(table.userId, table.name),
    credentialUniqueIdx: uniqueIndex("v2_uq_machines_credential_hash").on(table.credentialHash),
  }),
);

/** Users a machine is shared with; they reach it as `<owner username>/<name>`. */
export const machineGrants = v2.table(
  "machine_grants",
  {
    machineId: uuid("machine_id").notNull(),
    granteeId: varchar("grantee_id", { length: 255 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ name: "v2_pk_machine_grants", columns: [table.machineId, table.granteeId] }),
    granteeIdx: index("v2_idx_machine_grants_grantee").on(table.granteeId),
  }),
);

/** Commands run on a machine; each is a Task Run, which holds its state. */
export const machineRuns = v2.table(
  "machine_runs",
  {
    taskRunId: uuid("task_run_id").primaryKey(),
    machineId: uuid("machine_id").notNull(),
    /** Set when someone asks to stop it while it runs; the machine stops it when it next syncs. */
    stopRequestedAt: timestamp("stop_requested_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    machineCreatedIdx: index("v2_idx_machine_runs_machine_created").on(table.machineId, table.createdAt),
  }),
);

export const contributions = v2.table(
  "contributions",
  {
    source: text("source").$type<"gift" | "transfer" | "checkout">().notNull(),
    sourceId: text("source_id").notNull(),
    senderId: varchar("sender_id", { length: 255 }).notNull(),
    recipientUserId: varchar("recipient_user_id", { length: 255 }),
    recipientSpaceId: uuid("recipient_space_id"),
    appId: uuid("app_id"),
    // Billing usd_micro_cent. A refunded order stays at zero, even on late replay.
    amount: bigint("amount", { mode: "bigint" }).notNull(),
    creditParts: jsonb("credit_parts").$type<Record<string, number>>().notNull().default({}),
    settledAt: timestamp("settled_at", { withTimezone: true }).notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.source, t.sourceId] }),
    target: check("contributions_target", sql`(${t.source} = 'gift' and ${t.recipientUserId} is not null and ${t.recipientSpaceId} is null) or (${t.source} in ('transfer', 'checkout') and ${t.recipientUserId} is null and ${t.recipientSpaceId} is not null)`),
    positive: check("contributions_amount", sql`${t.amount} > 0 or (${t.source} = 'checkout' and ${t.amount} = 0)`),
    sent: index("v2_idx_contributions_sent").on(t.senderId, t.settledAt),
    received: index("v2_idx_contributions_received").on(t.recipientUserId, t.settledAt).where(sql`${t.recipientUserId} is not null`),
    space: index("v2_idx_contributions_space").on(t.recipientSpaceId, t.settledAt).where(sql`${t.recipientSpaceId} is not null`),
  }),
);

export const userConnections = v2.table(
  "user_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: varchar("user_id", { length: 255 }).notNull(),
    connector: varchar("connector", { length: 32 }).$type<ConnectorId>().notNull(),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    label: text("label").notNull(),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    settings: jsonb("settings").$type<Record<string, string>>().notNull().default({}),
    secret: text("secret").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
    renewAt: timestamp("renew_at", { withTimezone: true }),
    status: varchar("status", { length: 16 }).$type<ConnectionStatus>().notNull().default("active"),
    error: text("error"),
    refreshClaim: varchar("refresh_claim", { length: 64 }),
    refreshClaimedAt: timestamp("refresh_claimed_at", { withTimezone: true }),
    exclusiveKey: varchar("exclusive_key", { length: 300 }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** Renewals keep it; listeners restart when it changes. */
    signedInAt: timestamp("signed_in_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userAccountUniqueIdx: uniqueIndex("v2_uq_user_connections_user_account").on(table.userId, table.connector, table.accountId),
    exclusiveKeyUniqueIdx: uniqueIndex("v2_uq_user_connections_exclusive_key").on(table.exclusiveKey),
    renewAtIdx: index("v2_idx_user_connections_renew_at").on(table.renewAt).where(sql`${table.status} = 'active' and ${table.renewAt} is not null`),
    statusCheck: check("v2_chk_user_connections_status", sql`${table.status} in ('active', 'needs_reauth')`),
  }),
);
