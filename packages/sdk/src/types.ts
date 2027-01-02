export type {
  ContributionQuery,
  ContributionPage,
  ContributionGroup,
  ContributionHistory,
  ContributionPeriod,
  ContributionPeer,
  Gift,
  GiftCatalog,
  GiftCreateInput,
  GiftPage,
  GiftState,
  GiftTier,
  GiftUser,
  SpaceWalletSummary,
  SpaceWalletActivity,
  SpaceWalletActivityPage,
  SpaceWalletFunding,
  SpaceWalletFundingTier,
  SpaceWalletTransferState,
  SpaceWalletTransferStatus,
  WorkspaceUsage,
  BillingQuota,
  ListBillingQuotasResponse,
  ModelOffer,
  ModelQuotaOffer,
} from "@cohub/protocol";
import type { ChatSystemMessage, ModelOffer, PromptCacheControl, SystemPromptInput, WorkspaceUsage } from "@cohub/protocol";
import type { UsageAttributionRanking, UsageAttributionSubject, UsageChargeModel, UsageChargePricing } from "@cohub/protocol/model-usage";
export type {
  AppModelUsageStats,
  ModelCategory,
  ModelUsageOperation,
  ModelUsageTotals,
  UsageAttribution,
  UsageAttributionKind,
  UsageAttributionRanking,
  UsageAttributionSubject,
  UsageChargeModel,
  UsageChargePricing,
} from "@cohub/protocol/model-usage";
import type { AppRecord } from "./apis/apps.js";
export type { SessionArchiveFilter, SessionStats, ExecutionStats, TurnMetrics, RequestMetric } from "@cohub/protocol/model";
import type { MediaFacts } from "@cohub/protocol/core";
import type {
  SessionBindingRecord as ProtocolSessionBindingRecord,
  SessionRecord as ProtocolSessionRecord,
  SessionFileChangeKind,
  SessionFileRecord,
  SessionFilesResponse,
  SessionForkRecord,
  SessionTurnIndexItem,
  SessionTurnRecord,
  SessionTurnSegmentRecord,
  MessageToolCallsFile,
  StoredIntermediateMessage,
  StoredToolCall,
  TurnIntermediateMessagesFile,
  SpaceTurnAuthorFilter as ProtocolSpaceTurnAuthorFilter,
  SpaceTurnListItem as ProtocolSpaceTurnListItem,
  SpaceTurnsResponse as ProtocolSpaceTurnsResponse,
} from "@cohub/protocol/model";
import type {
  ModelStatusEntry,
  ModelStatusResponse,
} from "@cohub/protocol/model/status";
import type {
  ContentBlock,
  Usage,
} from "@cohub/protocol/core";
import type {
  CreateGenerationTaskRequest,
  CreateGenerationTaskResponse,
  EstimateGenerationRequest,
  EstimateGenerationResponse,
  GenerationContentBlock,
  GenerationPolicy,
  GenerationResult,
  GenerationTaskResult,
  GenerationUsageBilling,
  ListGenerationModelsResponse,
  PublicGenerationDeclaration,
} from "@cohub/protocol/generation";
import type { MessageRecord, SessionTurnReplyMode } from "@cohub/protocol/model";
import type { ApprovalMode, HarnessKind, ModelThinkingLevel, SearchTextRange, SpaceChannelInput, UsageCredential } from "@cohub/protocol";
import type { TaskRunBoard } from "@cohub/protocol/task";
export type { TaskRunBoard } from "@cohub/protocol/task";

export type { SearchTextRange, SpaceChannel, SpaceChannelInput } from "@cohub/protocol";

export type {
  BoardAnimation,
  BoardAnimationHeader,
  BoardApplyInput,
  BoardApplyResult,
  BoardChangeSummary,
  BoardCheckpointReadResult,
  BoardColor,
  BoardCreateInput,
  BoardDelta,
  BoardDiagnostic,
  BoardDocument,
  BoardHistoryInput,
  BoardHistoryPage,
  BoardItem,
  BoardKeyframe,
  BoardManifest,
  BoardMarker,
  BoardPatch,
  BoardPlaybackCommand,
  BoardPlaybackSnapshot,
  BoardReadInput,
  BoardReadResult,
  BoardRecord,
  BoardSettings,
  BoardSnapshot,
  BoardStyle,
  BoardTrack,
  BoardTransactionRecord,
  SpaceStartupResponse,
} from "@cohub/protocol";

export type {
  ChannelConfig,
  ChannelHealth,
  ChannelHealthReasonCode,
  ChannelRuntimeState,
  DiscordChannelConfig,
  DiscordChatCommand,
  DiscordCommand,
  DiscordMessageCommand,
  DiscordCommandOption,
  DiscordCommandOptionType,
  FeishuChannelConfig,
} from "@cohub/protocol/gateway/types";

export type SpaceTurnAuthorFilter = ProtocolSpaceTurnAuthorFilter;
export type SpaceTurnListItem = ProtocolSpaceTurnListItem;
export type SpaceTurnsResponse = ProtocolSpaceTurnsResponse;

export type ApiError = {
  message: string;
};

export type UserMetadata = {
  public: Record<string, unknown>;
  private: Record<string, unknown>;
};

export type UserMetadataUpdate = Partial<UserMetadata> & { namespace: string };

export type UserProfile = {
  userUuid: string;
  logtoUserId?: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  syncedAt?: string;
};

export type PublicUserProfile = {
  userUuid: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
};

export type BatchUserProfilesResponse = {
  profiles: Record<string, PublicUserProfile>;
  missingUserUuids: string[];
};

export type PublicUserSpaceItem = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  publicProfile: { avatarUrl: string | null };
  accessLabel: "public" | "sign-in-required";
  spaceUrl: string;
  updatedAt: string | null;
};

export type PublicUserAppItem = {
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  icon?: string | null;
  spaceSlug: string;
  spaceName: string;
  publicUrl: string;
  publishedAt: string | null;
  updatedAt: string | null;
};

/**
 * Public slug lookups carry the canonical public path (request query preserved)
 * when the request used an old username or Space slug.
 */
export type PublicSlugRedirect = { redirectTo?: string };

export type PublicUserPageResponse = PublicSlugRedirect & {
  profile: PublicUserProfile & { publicMetadata?: Record<string, UserMetadata["public"]> };
  spaces: PublicUserSpaceItem[];
  apps: PublicUserAppItem[];
};

export type SpacePresenceUser = {
  userId: string;
  connectionCount: number;
  lastSeenAt: string;
  meta: Record<string, unknown> | null;
  metas: Record<string, unknown>[];
  profile: PublicUserProfile;
};

export type SpacePresenceSnapshot = {
  spaceId: string;
  users: SpacePresenceUser[];
  updatedAt: string;
};

export type MeResponse = {
  uuid: string;
  profile: UserProfile;
  email: string | null;
};

export type BillingPluginStatus = {
  provider: "disabled" | "talesofai";
  configured: boolean;
  reason?: string;
};

export type BillingCreditUnit = {
  tokenType: string;
  displayCurrency: "USD";
  displayUnit: string;
  unitToUsd: number;
  unitsPerUsd: number;
  usdDecimalPlaces: number;
};

export type BillingCreditGrantStatus = {
  id: string;
  tokenType: string;
  benefitKey: string | null;
  benefitName: string | null;
  grantKind: string | null;
  sourceType: string | null;
  sourceId: string | null;
  status: string;
  availableNow: boolean | null;
  unavailableReasons: string[];
  remainingAmount: number;
  remainingAmountUsd: number;
  originalAmount: number | null;
  originalAmountUsd: number | null;
  consumedAmount: number | null;
  consumedAmountUsd: number | null;
  usageConsumedAmount: number | null;
  usageConsumedAmountUsd: number | null;
  settledOverageAmount: number | null;
  settledOverageAmountUsd: number | null;
  consumedPercent: number | null;
  effectiveAt: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  createdAt: string;
};

export type BillingCreditExpiryGroup = {
  key: "expired" | "lt_7d" | "lt_30d" | "gte_30d" | "never";
  remainingAmountUsd: number;
  grants: BillingCreditGrantStatus[];
};

export type BillingCreditStatus = {
  netUsd: number;
  globalAvailableUsd?: number | null;
  groups: BillingCreditExpiryGroup[];
};

export type BillingProductKind = "plan" | "addon";

export type BillingProductBillingInterval =
  | "monthly"
  | "quarterly"
  | "yearly"
  | "one_time"
  | "other";

export type BillingProductPricing = {
  amountMinor: number;
  amountUsd: number;
  compareAtAmountMinor: number | null;
  compareAtAmountUsd: number | null;
  discountLabel: string | null;
  discountRate: number | null;
};

export type BillingDiscountPricing = {
  amountMinor: number;
  amountUsd: number;
  discountAmountMinor: number;
  discountAmountUsd: number;
  paidAmountMinor: number;
  paidAmountUsd: number;
  currency: string;
};

export type BillingDiscountOfferRef = {
  key: string;
  revision: string;
};

export type BillingDiscountOffer = {
  ref: BillingDiscountOfferRef;
  name: string;
  duration: "once" | "forever";
  endsAt: string | null;
  pricing: BillingDiscountPricing;
};

export type BillingProductPromotion = {
  kind: "first_purchase";
  percentOff: number;
  endsAt: string | null;
};

export type BillingProductDisplay = {
  description: string | null;
  benefits: string[];
  creditsAmount: number | null;
  validity: string | null;
  creditBenefits: BillingProductCreditBenefit[];
};

export type BillingProductCreditBenefit = {
  key: string;
  name: string;
  tokenType: string;
  grantKind: string;
  scope: string;
  cycleAmount: number;
  cycleAmountUsd: number;
  periodAmount: number;
  periodAmountUsd: number;
  expiresInDays: number | null;
};

export type BillingCatalogProduct = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: string;
  visibility: string;
  billingChannel?: "billing" | "store";
  billingType: string;
  billingPeriod: string;
  billingIntervalCount: number;
  currency: string;
  kind: BillingProductKind;
  interval: BillingProductBillingInterval;
  pricing: BillingProductPricing;
  promotion: BillingProductPromotion | null;
  offer: BillingDiscountOffer | null;
  display: BillingProductDisplay;
  isDefaultPlan: boolean;
};

export type SpaceCommerceFeatureBenefit = {
  key: string;
  name: string;
  description: string | null;
  status: string;
  type: "feature";
  config: { type: "feature"; metadata: Record<string, string | number | boolean> };
};

export type SpaceCommerceCreditsBenefit = {
  key: string;
  name: string;
  description: string | null;
  status: string;
  type: "credits";
  config: { type: "credits"; amount: number; expiresInDays: number | null };
};

export type SpaceCommerceBenefit = SpaceCommerceFeatureBenefit | SpaceCommerceCreditsBenefit;

export type SpaceCommerceProductCreditBenefit = {
  key: string;
  name: string;
  amount: number;
  expiresInDays: number | null;
};

export type SpaceCommerceProduct = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: string;
  visibility: string;
  billingType: string;
  billingPeriod: string;
  billingIntervalCount: number;
  currency: string;
  kind: "addon";
  interval: "one_time";
  pricing: {
    amountMinor: number;
    amountUsd: number;
    compareAtAmountMinor: number | null;
    compareAtAmountUsd: number | null;
    discountLabel: string | null;
    discountRate: number | null;
  };
  display: {
    description: string | null;
    benefits: string[];
    creditsAmount: number | null;
    validity: string | null;
    creditBenefits: SpaceCommerceProductCreditBenefit[];
  };
  cohubBalance: {
    amountUsd: number;
    amountMinor: number;
    policyVersion: string;
  } | null;
  isDefaultPlan: boolean;
};

export type SpaceCommerceProductBenefitBinding = {
  id: string | null;
  productKey: string;
  benefitKey: string;
  createdAt: string | null;
};

export type SpaceCommerceBuyerProfile = {
  displayName: string;
  avatarUrl: string | null;
};

export type SpaceCommerceOrder = {
  id: string;
  productKeySnapshot: string;
  productNameSnapshot: string;
  status: string;
  amountSnapshot: number;
  paidAmountSnapshot: number;
  createdAt: string;
  paidAt: string | null;
  buyerProfile: SpaceCommerceBuyerProfile | null;
};

export type BillingRenewalRecovery = {
  state: "none" | "grace" | "closing";
  effectiveEndsAt: string | null;
  payInvoice: { allowed: boolean; reason: string | null };
  endRecovery: { allowed: boolean; reason: string | null };
  subscribe: { allowed: boolean; reason: string | null };
};

export type BillingSubscriptionSummary = {
  id: string;
  productKey: string | null;
  productName: string | null;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  renewalRecovery?: BillingRenewalRecovery;
};

export type BillingPaymentStatus = {
  available: boolean;
  reason: string | null;
};

export type BillingCatalog = {
  userId: string;
  billing: BillingPluginStatus;
  payment: BillingPaymentStatus;
  products: BillingCatalogProduct[];
  plans: BillingCatalogProduct[];
  addons: BillingCatalogProduct[];
  currentSubscriptions: BillingSubscriptionSummary[];
  hasActiveSubscription: boolean;
  defaultPlanProductKey: string | null;
};

export type BillingHistoryPagination = {
  hasMore: boolean;
  nextPage: number | null;
};

export type BillingCheckoutActionState = {
  canPay: boolean;
  checkoutUrl: string | null;
  checkoutUsable: boolean;
  canCancelCheckout: boolean;
  canCancelAutoRenew: boolean;
  unavailableReason: string | null;
};

export type BillingSubscriptionHistoryStatus = {
  paymentConflict?: { reason: string; amountMinor: number; currency: string | null };
  id: string;
  externalUserId: string;
  productKey: string;
  productName: string;
  status: string;
  amountMinor: number;
  amountUsd: number | null;
  currencyExponent?: number;
  paidAmountMinor: number;
  paidAmountUsd: number | null;
  currency: string;
  billingPeriod: string;
  billingIntervalCount: number;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  renewalRecovery?: BillingRenewalRecovery;
  canceledAt: string | null;
  checkoutExpiresAt: string | null;
  checkoutCanceledAt: string | null;
  checkoutExpiredAt: string | null;
  paymentConflictedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  providerStatus: string | null;
  providerTerminal: boolean;
  checkoutStatus: string | null;
  actions: BillingCheckoutActionState;
};

export type BillingSubscriptionHistoryList = {
  userId: string;
  billing: BillingPluginStatus;
  page: number;
  limit: number;
  items: BillingSubscriptionHistoryStatus[];
  pagination: BillingHistoryPagination;
};

export type BillingCheckoutResult = {
  userId: string;
  billing: BillingPluginStatus;
  payment: BillingPaymentStatus;
  productKey: string;
  checkoutUrl: string | null;
  checkoutUsable: boolean;
  message: string | null;
  orderId: string | null;
  subscriptionId: string | null;
  reused: boolean;
};

export type BillingCheckoutConfirmation = {
  checkoutUrl?: string | null;
  canRestart?: boolean;
  productKey: string;
  settled: boolean;
  status: string | null;
  pending: boolean;
  productName: string | null;
};

export type BillingPromotionCodePreview = {
  userId: string;
  productKey: string;
  promotionCode: string;
  eligible: boolean;
  reasonCode: string | null;
  message: string | null;
  name: string | null;
  duration: "once" | "forever" | null;
  endsAt: string | null;
  pricing: BillingDiscountPricing | null;
};

export type BillingRedemptionResult = {
  userId: string;
  billing: BillingPluginStatus;
  redeemed: boolean;
  message: string | null;
  redemptionRecordId: string | null;
  itemCount: number;
};

export type BillingConversionIntent = {
  level: "soft" | "hard";
  reason:
    | "negative_balance"
    | "negative_balance_limit_exceeded"
    | "balance_not_positive"
    | "minimum_balance_not_met"
    | "trial_credit_owner_only"
    | "feature_not_entitled";
  audience: "free" | "paid" | "unknown";
  preferredOfferKind: "plan" | "upgrade" | "addon" | "mixed";
  title: string;
  message: string;
  primaryAction: {
    label: string;
    action: "open_billing_conversion";
    href?: string;
  };
  source: string;
};

/**
 * Standard `billing` payload on 402 error bodies and soft-warning success
 * responses. `conversion` drives the shared upgrade UI.
 */
export type BillingResponsePayload = {
  conversion: BillingConversionIntent;
  status?: "blocked" | "allowed_with_debt";
  netUsd?: number;
  hardNegativeLimitUsd?: number;
  minimumBalanceUsd?: number;
};

export type BillingBalanceActivityKind =
  | "grant"
  | "usage"
  | "reversal"
  | "refund"
  | "expire"
  | "revoke"
  | "adjust";

export type BillingBalanceActivityStatus = "covered" | "overage" | "partial" | null;

export type BillingBalanceActivity = {
  id: string;
  kind: BillingBalanceActivityKind;
  tokenType: string;
  title: string;
  description: string | null;
  usageType: string | null;
  sourceType: string | null;
  sourceId: string | null;
  operationId: string | null;
  amountUsd: number;
  status: BillingBalanceActivityStatus;
  createdAt: string;
  /** Usage paid entirely from a quota balance, in its raw units; `amountUsd` is then 0. */
  quota?: { tokenType: string; units: number } | null;
  attribution?: UsageAttributionSubject | null;
  model?: UsageChargeModel | null;
  pricing?: UsageChargePricing | null;
  counterparty?: string | null;
};

export type BillingBalanceActivityFilter = "usage" | "grant" | "refund";

export type BillingBalanceActivityList = {
  userId: string;
  billing: BillingPluginStatus;
  tokenType: string;
  unit: BillingCreditUnit;
  limit: number;
  items: BillingBalanceActivity[];
  /** Opaque; pass back as `cursor` to read older activity. Null at the end of history. */
  nextCursor: string | null;
};

export type UserRulesResponse = {
  content: string;
  updatedAt: string | null;
  source: "home-space";
  path: string;
};

export type {
  ContentBlock,
  MessageRecord,
  SessionTurnRecord,
  SessionTurnIndexItem,
  MessageToolCallsFile,
  StoredIntermediateMessage,
  StoredToolCall,
  TurnIntermediateMessagesFile,
  SessionFileChangeKind,
  SessionFileRecord,
  SessionFilesResponse,
  SessionForkRecord,
  SessionTurnSegmentRecord,
  CreateGenerationTaskRequest,
  CreateGenerationTaskResponse,
  EstimateGenerationRequest,
  EstimateGenerationResponse,
  GenerationContentBlock,
  GenerationPolicy,
  GenerationResult,
  GenerationTaskResult,
  GenerationUsageBilling,
  ListGenerationModelsResponse,
  PublicGenerationDeclaration,
  ModelStatusEntry,
  ModelStatusResponse,
};

export type SpaceFsEntry = {
  name: string;
  path: string;
  type: "file" | "dir" | "symlink";
  size: number;
  mimeType: string | null;
  mtimeMs: number;
};

export type SpaceFsTreeResponse = { path: string; entries: SpaceFsEntry[] };
export type SpaceFsListOptions = { pagination: true; limit?: number; cursor?: string };
export type SpaceFsTreePage = SpaceFsTreeResponse & { nextCursor: string | null; truncated: boolean };
export type SpaceFsFileKind = "text" | "binary";
export type SpaceFsEncoding = "utf-8" | "base64";
export type SpaceFsFileResponse = {
  path: string;
  name: string;
  size: number;
  mimeType: string | null;
  mtimeMs: number;
  /** File metadata change time in epoch milliseconds, when available. */
  ctimeMs?: number;
  kind: SpaceFsFileKind;
  encoding: SpaceFsEncoding;
  content: string;
  delivery?: "inline" | "url";
  url?: string;
  /** Opaque Runtime file version, independent of the stream URL's lifetime. */
  readVersion?: string;
  /** Expiration of a temporary file URL, in epoch milliseconds. */
  urlExpiresAt?: number;
  /** Same bytes as `url`, served as an attachment under `name`. */
  downloadUrl?: string;
  media?: MediaFacts;
};
export type SpaceFsReadFilesInput = {
  paths: string[];
};
export type SpaceFsReadFilesError = {
  path: string;
  code: string;
  message: string;
  status: number;
};
export type SpaceFsPreparingFile = {
  path: string;
  name: string;
  size: number;
  mimeType: string | null;
  mtimeMs: number;
  retryAfterMs: number;
};
export type SpaceFsReadFilesResponse = {
  files: SpaceFsFileResponse[];
  preparing?: SpaceFsPreparingFile[];
  errors: SpaceFsReadFilesError[];
};
export type SpaceFsWriteFileInput = {
  path: string;
  content: string;
  encoding: SpaceFsEncoding;
  exclusive?: boolean;
  expected?: {
    mtimeMs: number;
    size: number;
  };
  mutationId?: string;
};
export type SpaceFsWriteResult = { path: string; size: number; mtimeMs: number; created: boolean; createdDirs: string[] };
export type SpaceFsMoveInput = {
  fromPath: string;
  toPath: string;
  mutationId?: string;
};
export type SpaceFsNodeType = "file" | "dir" | "symlink" | "unknown";
export type SpaceFsMoveResult = { fromPath: string; toPath: string; nodeType: SpaceFsNodeType; createdDirs: string[] };
export type SpaceFsCreateDirectoryInput = {
  path: string;
  mutationId?: string;
};
export type SpaceFsCreateDirectoryResult = { path: string; mtimeMs: number; created: boolean; createdDirs: string[] };
export type SpaceFsDeleteNodeInput = {
  path: string;
  recursive?: boolean;
  mutationId?: string;
};
export type SpaceFsDeleteResult = { path: string; deleted: true; nodeType: SpaceFsNodeType };
export type SpaceFsUploadEntry = {
  path: string;
  name: string;
  size: number;
  mimeType: string | null;
  mtimeMs: number;
  /** Whether this upload created the file rather than replacing it. */
  created?: boolean;
};
export type SpaceFsUploadError = {
  name: string;
  code: "file_too_large" | "name_invalid" | "path_invalid" | "write_failed" | "object_missing";
  message: string;
};
export type SpaceFsUploadResponse = {
  uploaded: SpaceFsUploadEntry[];
  errors: SpaceFsUploadError[];
  /** Workspace-relative directories created while materializing the upload. */
  createdDirs?: string[];
};
export type SpaceFsUploadPlanEntryInput = {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  mimeType?: string | null;
  lastModified?: number;
  /**
   * Optional durable public URL. When set, client skips PUT and complete pulls from this URL.
   * Must be an allowed public-asset origin.
   */
  downloadUrl?: string;
  transferId?: string;
};
export type SpaceFsUploadDestination =
  | {
      kind: "workspace";
      targetDir?: string;
    }
  | {
      kind: "sandbox_tmp";
      /** Optional association only; materialize path is /tmp/uploads/{uploadId}. */
      sessionId?: string;
    };
export type SpaceFsCreateUploadInput = {
  resumable?: boolean;
  destination: SpaceFsUploadDestination;
  entries: SpaceFsUploadPlanEntryInput[];
};
export type SpaceFsUploadPlanEntry = {
  transferId?: string;
  id: string;
  /** Present for client-PUT entries; omitted for remote downloadUrl entries. */
  objectKey?: string;
  /** Present for client-PUT entries; omitted for remote downloadUrl entries. */
  uploadUrl?: string;
  headers?: Record<string, string>;
  /** Echo of remote source when entry uses downloadUrl. */
  downloadUrl?: string;
};
export type SpaceFsCreateUploadResponse = {
  uploadId: string;
  expiresAt: string;
  entries: SpaceFsUploadPlanEntry[];
};
export type SpaceFsCompleteUploadInput = {
  entries: Array<{ id: string; etag?: string | null }>;
};
export type SpaceFsCompleteUploadResponse = {
  ok: true;
  uploaded: SpaceFsUploadEntry[];
};
export type SpaceFsUploadProgress = {
  phase: "queued" | "importing" | "done" | "failed";
  totalFiles: number;
  importedFiles: number;
  totalBytes: number;
  importedBytes: number;
  currentPath?: string;
  errors: SpaceFsUploadError[];
};
export type {
  SpaceFsSymlink,
  SpaceFsCopyError,
  SpaceFsCopyInput,
  SpaceFsCopyOptions,
  SpaceFsCopyResponse,
  SpaceFsCopyResult,
  SpaceFsCopySource,
  SpaceFsCopyStats,
  SpaceFsCopyStatus,
} from "@cohub/protocol/fs";


export type SessionBindingRecord = ProtocolSessionBindingRecord;

export type SessionRecord = ProtocolSessionRecord & {
  bindings?: SessionBindingRecord[];
  totalMessages?: number;
  totalToolCalls?: number;
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalCost?: string | number | null;
};

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export type SpaceSandboxAutoDestroyInput = { mode: "idle"; ttlSeconds: number };
export type SpaceSandboxAutoDestroyPolicy = SpaceSandboxAutoDestroyInput | { mode: "never" };

export type SpaceSandboxProvider = "cloud" | "local";
export type SandboxSpecId = "standard" | "boost" | "ultra";

export type SpaceSandboxConfig = {
  provider?: SpaceSandboxProvider;
  autoDestroy: SpaceSandboxAutoDestroyPolicy;
  spec?: SandboxSpecId;
  image?: import("@cohub/protocol/sandbox").SandboxImageId;
  preferences?: import("@cohub/protocol/sandbox").SandboxPreferenceStatus;
  appliedSpec?: SandboxSpecId | null;
  specPendingRestart?: boolean;
  allowedSpec?: SandboxSpecId;
  specs?: Record<string, unknown>;
};

export type SpaceGuestConfig = {
  appId: string;
};

export type SpaceConfig = {
  sandbox?: SpaceSandboxConfig;
  guest?: SpaceGuestConfig;
};

export type SpaceBootstrapSource =
  | { type: "blank" }
  | { type: "git_repo"; repoUrl: string; ref?: string | null }
  | { type: "checkpoint"; checkpointId: string };

export type SpaceBootstrapStatus = "pending" | "running" | "ready" | "failed";

export type SpaceBootstrapStage =
  | "prepare"
  | "import"
  | "checkpoint_restore"
  | "finalize";

export type SpaceBootstrapMeta = {
  source: SpaceBootstrapSource;
  status: SpaceBootstrapStatus;
  stage: SpaceBootstrapStage | null;
  taskRunId: string | null;
  errorMessage: string | null;
  errorCode?: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  stageTimings?: Record<string, number>;
  initialCheckpointTaskRunId?: string | null;
};

export type SpaceLikeSticker = {
  url: string;
};

export type SpacePublicProfile = {
  avatarUrl: string | null;
  /** Replaces the heart on the Space's published Apps; null or absent keeps the heart. */
  likeSticker?: SpaceLikeSticker | null;
  fundingEnabled?: boolean;
};

export type SpaceMeta = JsonObject & {
  config?: SpaceConfig;
  extraEnv?: SpaceEnvInput[];
  bootstrap?: SpaceBootstrapMeta;
  publicProfile?: Partial<SpacePublicProfile> | null;
};

export type SpaceRecord = {
  id: string;
  userUuid: string;
  name: string | null;
  slug: string | null;
  description: string | null;
  suspendedAt?: string | null;
  baseCheckpointId?: string | null;
  headCheckpointId?: string | null;
  title: string | null;
  status: string | null;
  meta: SpaceMeta | null;
  publicProfile?: SpacePublicProfile;
  createdAt: string;
  updatedAt: string;
  lastActivityAt?: string | null;
  channels?: {
    id: string;
    name: string | null;
    provider: string;
    status: string;
  }[];
  access?: SpaceAccess;
  accessLevel?: "minimal";
  guestAppId?: string | null;
  ownerProfile?: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl"> | null;
  /** Space details only. Last pdu measurement of the cloud workspace; null for local sandboxes and before the first scan attempt. */
  workspaceUsage?: WorkspaceUsage | null;
  /** User-private label state returned by paginated account listings. */
  isPinned?: boolean;
  isArchived?: boolean;
  relation?: "owner" | "member" | "public";
  joinedAt?: string;
  /** Recent listings only: the viewer's latest session message, visit, or joining. */
  personalActivityAt?: string;
};

export type SpaceListFilter = "recent" | "all" | "mine" | "pinned" | "archived";

export type SpaceListOptions = {
  limit?: number;
  cursor?: string | null;
  filter?: SpaceListFilter;
  query?: string;
  name?: string;
  recentSpaces?: readonly { id: string; timestamp: number }[];
};

export type SpaceListPage = {
  items: SpaceRecord[];
  pageInfo: { nextCursor: string | null; hasMore: boolean };
};

export type SpaceConfigInput = {
  sandbox?: {
    provider?: SpaceSandboxProvider;
    autoDestroy?: SpaceSandboxAutoDestroyInput;
    spec?: SandboxSpecId | null;
    image?: import("@cohub/protocol/sandbox").SandboxImageId | null;
  };
  guest?: SpaceGuestConfig | null;
};

export type CreateSpaceModInput = {
  modSpaceId: string;
  name?: string | null;
  mountSlug?: string | null;
  enabled?: boolean;
};

export type CreateSpaceInput = {
  name: string;
  slug?: string | null;
  description?: string | null;
  source?: string;
  extraEnv?: SpaceEnvInput[];
  channelBindings?: SpaceChannelBindingInput[];
  mods?: CreateSpaceModInput[];
  bootstrapSource?: SpaceBootstrapSource;
  config?: SpaceConfigInput;
  /** Serve the new Space from a folder on a machine, in the same request that creates it. */
  machine?: { name: string; root: string };
};

export type SpaceConfigResponse = {
  config: Required<Pick<SpaceConfig, "sandbox">> & { guest: SpaceGuestConfig | null };
};

export type SpaceConfigUpdateResponse = {
  space: SpaceRecord;
  sandbox?: {
    resized?: boolean;
    applying?: boolean;
    pendingRestart?: boolean;
    appliedSpec?: SandboxSpecId;
    skipped?: boolean;
    message?: string;
  };
};

export type SpaceCreateResponse = {
  space: SpaceRecord;
  taskRunId: string | null;
};

export type SpaceDefaultResponse = {
  space: SpaceRecord | null;
};

export type SpaceListItem = SpaceRecord;

export type SessionMessagesResponse = {
  session: SessionRecord;
  messages: MessageRecord[];
};

export type SessionMessageResponse = {
  session: SessionRecord;
  message: MessageRecord;
};

export type SessionMessagesPaginatedResponse = {
  session: SessionRecord;
  messages: MessageRecord[];
  hasMore: boolean;
  nextCursor: number | undefined;
};

export type SessionTurnsPaginatedResponse = {
  session: SessionRecord;
  access?: SpaceAccess;
  turns: SessionTurnRecord[];
  hasMore: boolean;
  nextCursor: number | undefined;
};

export type SessionTurnIndexResponse = {
  session: SessionRecord;
  turns: SessionTurnIndexItem[];
  hasMore: boolean;
  nextCursor: number | undefined;
};

export type SessionTurnWindowResponse = {
  session: SessionRecord;
  turns: SessionTurnRecord[];
  hasMoreOlder: boolean;
  hasMoreNewer: boolean;
  oldestCursor: number | undefined;
  newestCursor: number | undefined;
  anchorSequence: number | undefined;
};

export type SessionTurnResponse = {
  session: SessionRecord;
  turn: SessionTurnRecord;
  billing?: BillingResponsePayload | null;
};

export type SessionTurnSignedUrlsResponse = {
  urls: Record<string, string>;
};

export type SessionTurnStreamSnapshotResponse = {
  snapshot: {
    version: 2;
    spaceId: string;
    sessionId: string;
    turnId: string | null;
    anchorUserMessageId: string | null;
    seq: number;
    current: {
      messageId: string | null;
      messageOrdinal: number | null;
      content: ContentBlock[];
      appendPath: string | null;
    };
    intermediateMessages: Array<{
      messageId: string | null;
      messageOrdinal: number | null;
      content: ContentBlock[];
      id?: string;
      sessionId?: string;
      role?: "user" | "assistant" | "system";
      text?: string | null;
      provider?: string | null;
      model?: string | null;
      stopReason?: string | null;
      errorMessage?: string | null;
      usage?: Usage | null;
      toolCallsObjectKey?: string | null;
      meta?: Record<string, unknown> | null;
      createdAt?: string;
    }>;
    lifecycle?: {
      phase: "llm_call_started";
      llmRound: number;
      provider: string | null;
      model: string | null;
      at: string;
    } | null;
    updatedAt: number;
  } | null;
};

export type ModelCatalogEntry = {
  provider: string;
  id: string;
  model: Record<string, unknown>;
  offer?: ModelOffer | null;
};

export type PromptTemplateCatalogEntry = {
  name: string;
  description: string;
  argumentHint?: string;
  category?: string;
  /** When true, this prompt is surfaced as a quick action button above the chat composer. */
  quickAction?: boolean;
  /** Optional override label for the quick action button. */
  buttonLabel?: string;
  /** Optional sort weight for quick action buttons (ascending, lower first). */
  order?: number;
  scope: "platform" | "mod" | "user" | "project";
};

export type PromptTemplateCatalogResponse = {
  prompts: PromptTemplateCatalogEntry[];
};

export type SkillCatalogSource = {
  type: "mod";
  modSpaceId: string;
  mountSlug: string;
};

export type SkillCatalogEntry = {
  name: string;
  description: string;
  scope: "platform" | "mod" | "user" | "project";
  source?: SkillCatalogSource;
};

export type SkillCatalogResponse = {
  skills: SkillCatalogEntry[];
};

export type SpaceEnvInput = {
  name: string;
  value: string;
  /** Hidden from the output of commands the Agent runs. Left out, an existing env keeps its kind and a new one is plain. */
  secret?: boolean;
};

export type SpaceChannelBindingInput = SpaceChannelInput & {
  connectionId: string;
};

export type GlobalSearchType = "chat" | "space" | "label";

export type GlobalSearchViewerRelation = "creator" | "participant" | "unrelated";

export type GlobalSearchChatHit = {
  turnId: string;
  sequence: number;
  excerpt: string;
  highlights: SearchTextRange[];
};

export type GlobalSearchResult = {
  type: GlobalSearchType;
  id: string;
  spaceId: string;
  sessionId: string | null;
  title: string;
  titleHighlights?: SearchTextRange[];
  excerpt?: string | null;
  hit?: GlobalSearchChatHit | null;
  matchCount?: number;
  spaceName?: string | null;
  ownerProfile?: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl"> | null;
  spaceProfile?: SpacePublicProfile | null;
  matchedField: "userText" | "title" | "name" | "description" | "labelName" | "labelItemContent";
  viewerRelation?: GlobalSearchViewerRelation | null;
  effectiveTier?: number | null;
  href: string;
  score: number;
  textScore: number;
  recencyScore: number;
  typePriorityScore: number;
  membershipPriorityScore?: number;
  /** Spaces only: the viewer's own Pinned / Archived labels. */
  isPinned?: boolean;
  isArchived?: boolean;
  labelRef?: string | null;
  labelName?: string | null;
  labelResourceType?: LabelResourceType | null;
  labelResourceRef?: string | null;
  updatedAt: string | null;
  source: "remote";
};

export type GlobalSearchResponse = {
  items: GlobalSearchResult[];
  query: string;
  source: "remote";
  degraded?: boolean;
};

export type PaletteOverviewSpaceRelation = "owner" | "member" | "public";

export type PaletteOverviewSpace = {
  id: string;
  name: string | null;
  description: string | null;
  ownerProfile: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl"> | null;
  spaceProfile: SpacePublicProfile | null;
  isPinned: boolean;
  isArchived?: boolean;
  relation: PaletteOverviewSpaceRelation;
  lastParticipatedAt: string | null;
  updatedAt: string | null;
};

export type PaletteOverviewResponse = {
  generatedAt: string;
  spaces: PaletteOverviewSpace[];
  /** Present when the server could not produce a complete overview. */
  degraded?: boolean;
};

export type CreateSpaceSessionInput = {
  creationKey?: string;
  title?: string | null;
  /** Optional channel; falls back to X-Cohub-Source-Via. */
  source?: string | null;
  labelRefs?: string[];
};

/**
 * Fork edge returned alongside a session page. `parentSessionId` and
 * `parentTitle` are null when the parent is not visible to the viewer.
 */
export type SessionListFork = Omit<SessionForkRecord, "parentSessionId"> & {
  parentSessionId: string | null;
  firstUserTextAfterFork?: string | null;
  parentTitle?: string | null;
};

export type SpaceSessionsResponse = {
  sessions: SessionRecord[];
  forks?: SessionListFork[];
  pageInfo?: {
    hasMore: boolean;
    nextCursor: string | null;
  };
};

export type UserSessionSpaceSummary = {
  id: string;
  name: string;
  slug: string | null;
  updatedAt?: string | null;
  publicProfile?: SpacePublicProfile | null;
};

/** Cross-space session list item returned by `GET /api/me/sessions`. */
export type UserSessionListItem = SessionRecord & {
  space?: UserSessionSpaceSummary | null;
};


export type UserSessionSourceKey = import("@cohub/protocol/model").SessionSourceKey;

export type UserSessionsResponse = {
  sessions: UserSessionListItem[];
  /** Fork edges for page sessions; only present with `includeForks`. */
  forks?: SessionListFork[];
  pageInfo?: {
    hasMore: boolean;
    nextCursor: string | null;
  };
};

export type PromptAccessMode = "read_only" | "full_access";

export type CreateSpacePromptInput = {
  /**
   * `note` records `content` without a reply and cannot be scheduled. `chat` runs the model on
   * the cohub harness without tools, under the Session's System prompt instead of the agent prompt.
   */
  mode?: "agent" | "chat" | "create" | "note";
  /**
   * Chat only: set the Session's System prompt before this message. `{ path }` reads a Space text
   * file once, `{ text, filename? }` takes it as given; omit to keep the current one.
   */
  systemPrompt?: SystemPromptInput;
  /** Chat only. */
  systemMessage?: ChatSystemMessage | null;
  /** Chat only, this Turn only. */
  temperature?: number | null;
  maxTokens?: number | null;
  cacheControl?: PromptCacheControl | null;
  /**
   * Deliver this Turn's final result back to the calling Turn's Chat: `note` records it,
   * `prompt` also runs that Chat's Agent. Needs an immediate prompt sent from a Cohub Turn.
   */
  reply?: SessionTurnReplyMode | null;
  generation?: {
    model: string;
    content: GenerationContentBlock[];
    parameters?: Record<string, unknown>;
    meta?: Record<string, unknown>;
    /** Independent tasks under this one Turn, each billed on its own. Defaults to 1. */
    count?: number;
  } | null;
  sessionId?: string | null;
  title?: string | null;
  /** Optional channel; falls back to X-Cohub-Source-Via. */
  source?: string | null;
  content?: ContentBlock[];
  /** Omit to continue the session's model on its Harness; a model it no longer offers falls back to the default. */
  model?: string | null;
  provider?: string | null;
  /** Harness for this turn; omit to continue the session's, or `cohub` for a new session. */
  harness?: HarnessKind | null;
  /** Optional thinking level override for this turn. Omit to inherit session default. */
  thinkingLevel?: ModelThinkingLevel | null;
  /** Optional context window for this session from this turn on, capped at the platform value. */
  contextWindow?: number | null;
  /** Compact the session context before this turn runs; immediate prompts to an existing cohub session only. */
  compactFirst?: boolean | null;
  /** Local Harness approval mode; requires Runtime support. Omit to continue the session's last one on this Harness. */
  approvalMode?: ApprovalMode | null;
  /** Local Harness service tier (for example Codex `priority`); omit to continue the session's with its model. */
  serviceTier?: string | null;
  clientMessageId?: string | null;
  generationPolicy?: GenerationPolicy | null;
  intent?: "followup" | "steer" | "compact" | null;
  accessMode?: PromptAccessMode | null;
  env?: Record<string, string> | null;
  labelRefs?: string[];
  schedule?:
    | { mode?: "immediate" }
    | { mode: "delay"; delayMs: number }
    | { mode: "at"; sendAt: string }
    | { mode: "repeat"; cronExpression: string; timezone: string };
};

export type CreateSpacePromptResponse =
  | (SessionTurnResponse & {
      mode: "immediate";
      execution?: { kind: "direct_generation"; taskRunId: string; taskRunIds?: string[] };
      /** Chat only: the System prompt Turn written just before `turn`, or `null` when it was unchanged. */
      systemPromptTurnId?: string | null;
    })
  | {
      mode: "delay" | "at";
      taskRunId: string;
      scheduledAt: string;
      sessionId: string | null;
    }
  | {
      mode: "repeat";
      cronJobId: string;
      nextRunAt: string;
      timezone: string;
      sessionId: string | null;
    }
  | import("@cohub/protocol").HeldPromptResponse;

export type {
  SystemPrompt,
  SystemPromptInput,
  ChatSystemMessage,
  PromptCacheControl,
  PromptCacheTtl,
  SystemMessageClearAt,
  CompletionAssistantMessage,
  CompletionImageInput,
  CompletionMessage,
  CompletionMessageInput,
  CompletionMessageRole,
  CompletionUsage,
  CreateSpaceCompletionInput,
  CreateSpaceDecisionInput,
  DecisionAnswer,
  DecisionModel,
  DecisionQuestion,
  DecisionState,
  DecisionStateImage,
  ListDecisionModelsResponse,
  ModelThinkingLevel,
  SpaceCompletionResult,
  SpaceCompletionStreamEvent,
  SpaceDecisionResult,
} from "@cohub/protocol";

export type CronJobPayload = Record<string, unknown>;

export type SendMessageCronJobPayload = CronJobPayload & {
  content: ContentBlock[];
  clientMessageId?: string;
  generationPolicy?: unknown;
  intent?: "followup" | "steer" | string;
  accessMode?: "read_only" | "full_access";
  env?: Record<string, string> | null;
  source?: string;
  sessionId?: string;
  title?: string;
  model?: string;
  provider?: string;
  thinkingLevel?: ModelThinkingLevel | null;
  labelIds?: string[];
};

export type CronJobUpdatePatch<TPayload extends CronJobPayload = CronJobPayload> = {
  title?: string;
  payload?: TPayload;
  cronExpression?: string;
  timezone?: string;
  enabled?: boolean;
};

export type CursorPageInfo = {
  hasMore: boolean;
  nextCursor: string | null;
};

export type CronJobRecord<TPayload extends CronJobPayload = CronJobPayload> = {
  id: string;
  userUuid: string;
  userProfile?: UserProfile;
  title: string;
  taskType: string;
  payload: TPayload;
  cronExpression: string;
  timezone: string;
  bullJobKey: string;
  spaceId: string | null;
  sessionId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type UserAppListItem = AppRecord & {
  space: UserSessionSpaceSummary;
  publicUrl: string | null;
};

export type UserCronJobListItem = Omit<CronJobRecord, "payload" | "bullJobKey"> & {
  space: UserSessionSpaceSummary | null;
  /** `lost` when the viewer can no longer manage it in its Space; the creator may still pause or delete it. */
  access: "full" | "lost";
  nextRunAt: string | null;
  lastRun: { status: TaskRunRecord["status"]; finishedAt: string | null; createdAt: string | null } | null;
};

export type UserListPage<T> = {
  items: T[];
  pageInfo: CursorPageInfo;
};

export type UserListOptions<F extends string> = {
  filter?: F;
  cursor?: string | null;
  limit?: number;
};

export type TaskRunDetailResponse = {
  run: TaskRunRecord;
  progress: unknown;
  boards?: TaskRunBoard[];
};

export type TaskRunRecord = {
  id: string;
  jobId: string;
  cronJobId: string | null;
  taskType: string;
  status: "pending" | "running" | "completed" | "failed";
  payload: unknown;
  result: unknown;
  errorMessage: string | null;
  attemptCount: number;
  spaceId: string | null;
  sessionId: string | null;
  turnId: string | null;
  userUuid: string | null;
  userProfile?: UserProfile;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CheckpointRecord = {
  id: string;
  spaceId: string;
  commitHash: string;
  description: string;
  parentCheckpointId: string | null;
  rootCheckpointId?: string | null;
  forkCount: number;
  saveVersion?: number;
  meta?: Record<string, unknown> | null;
  createdAt: string;
};

export type SpaceCheckpointDetailResponse = {
  checkpoint: CheckpointRecord;
};

export type CheckpointDiffStatus = "A" | "M" | "D" | "R" | "C" | "T";

export type CheckpointDiffStats = {
  changedFileCount: number;
  addedFileCount: number;
  modifiedFileCount: number;
  deletedFileCount: number;
  renamedFileCount: number;
  copiedFileCount: number;
  additions: number;
  deletions: number;
};

export type CheckpointDiffFile = {
  status: CheckpointDiffStatus;
  path: string;
  oldPath?: string | null;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  asset: boolean;
};

export type CheckpointDiffDelivery = "inline" | "url";

export type CheckpointDiffSummary = {
  baseCheckpointId: string | null;
  baseCommitHash: string | null;
  headCheckpointId: string;
  headCommitHash: string;
  files: CheckpointDiffFile[];
  truncated: boolean;
  stats: CheckpointDiffStats;
  delivery?: CheckpointDiffDelivery;
  url?: string;
  precomputed?: boolean;
};

export type CheckpointDiffPatchKind =
  | "text"
  | "binary"
  | "asset"
  | "too_large"
  | "unavailable";

export type CheckpointDiffPatchLine = {
  type: "context" | "add" | "del" | "hunk" | "meta";
  text: string;
};

export type CheckpointDiffFileResponse = {
  path: string;
  oldPath?: string | null;
  status: CheckpointDiffStatus | null;
  kind: CheckpointDiffPatchKind;
  binary: boolean;
  asset: boolean;
  additions: number | null;
  deletions: number | null;
  oldSize?: number | null;
  newSize?: number | null;
  truncated: boolean;
  lines: CheckpointDiffPatchLine[];
  delivery?: CheckpointDiffDelivery;
  url?: string;
  precomputed?: boolean;
};

export type SpacePendingDiffSummary = {
  baseCheckpointId: string | null;
  files: CheckpointDiffFile[];
  truncated: boolean;
  incomplete: boolean;
  stats: CheckpointDiffStats;
};

export type SpacePendingDiffFileResponse = CheckpointDiffFileResponse & {
  baseCheckpointId: string | null;
};

// ─── RBAC types ───

export type SpaceRole = "host" | "builder" | "guest";

export type SpaceMember = {
  userId: string;
  role: SpaceRole;
  profile: UserProfile;
  createdAt: string;
  updatedAt: string;
};

export type LabelScopeType = "space" | "user" | "org";

export type LabelSource = "user" | "system";

export type LabelResourceType = "session" | "checkpoint" | "file" | "space" | "app";

export type LabelRecord = {
  id: string;
  scopeType: LabelScopeType;
  scopeId: string;
  name: string;
  slug: string;
  parentId: string | null;
  depth: number;
  source: LabelSource;
  systemKey: string | null;
  rank: number;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type LabelListItem = LabelRecord & {
  children?: LabelListItem[];
};

export type LabelAssignmentRecord = {
  id: string;
  labelId: string;
  scopeType: LabelScopeType;
  scopeId: string;
  resourceType: LabelResourceType;
  resourceRef: string;
  rank: number | null;
  source: LabelSource;
  createdBy: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Label metadata joined in user-scope assignment responses. */
  labelSystemKey?: string | null;
  labelName?: string;
};

export type LabelAssignmentListItem = LabelAssignmentRecord & {
  href: string;
  resource: {
    title: string;
    subtitle: string | null;
    status: string | null;
  } | null;
};

export type LabelAssignmentPageInfo = {
  hasMore: boolean;
  nextCursor: string | null;
};

/** Optional hydrated session previews for label item pages (avoids N+1 session detail fetches). */
export type LabelItemsSessionFork = SessionListFork;

export type LabelItemsResponse = {
  items: LabelAssignmentListItem[];
  pageInfo: LabelAssignmentPageInfo;
  /** Hydrated sessions for this page (optional for older servers). */
  sessions?: SessionRecord[];
  /** Fork edges for page sessions (optional for older servers). */
  forks?: LabelItemsSessionFork[];
};

export type PatchResourceLabelsInput = {
  addLabelRefs?: string[];
  removeLabelRefs?: string[];
};

export type ResourceLabelsResponse = {
  labels: LabelListItem[];
  assignments: LabelAssignmentRecord[];
};

export type PatchResourceLabelsResponse = ResourceLabelsResponse & {
  changed: boolean;
};

export type SpaceModListItem = {
  id: string;
  spaceId: string;
  modSpaceId: string;
  name: string | null;
  mountSlug: string;
  mountPath: string;
  enabled: boolean;
  sortOrder: number;
  createdBy: string;
  createdAt: string | null;
  updatedAt: string | null;
  modSpaceName: string | null;
  modSpaceDescription: string | null;
};

/**
 * The full permission vocabulary, mirrored from `@cohub/core` permissions.
 * Kept as a runtime constant so hosts can validate untrusted scopes from
 * app iframes — TypeScript unions cannot constrain cross-window messages.
 */
export const PERMISSIONS = [
  "space.view",
  "space.edit",
  "space.create",
  "space.label.view",
  "space.label.manage",
  "space.label.assign",
  "session.view",
  "session.edit",
  "session.prompt.readonly",
  "session.prompt.fullaccess",
  "session.access.manage",
  "generation.create",
  "file.view",
  "file.view.filtered",
  "file.edit",
  "checkpoint.view",
  "checkpoint.edit",
  "member.view",
  "member.manage",
  "references.view",
  "channel.view",
  "channel.manage",
  "cronjob.view",
  "cronjob.manage",
  "taskrun.view",
  "command.execute",
  "sandbox.view",
  "sandbox.manage",
  "mod.view",
  "mod.manage",
  "space.commerce.view",
  "space.commerce.manage",
  "app.manage",
  "user.space.list",
  "user.session.list",
  "user.taskrun.list",
  "user.usage.read",
  "user.app.list",
  "user.cronjob.list",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Account-level permissions, not bound to a specific Space. Mirrored from
 * `@cohub/core` alongside {@link PERMISSIONS}. A request whose scopes are all
 * account-level needs no target Space and must not open a Space picker.
 */
export const USER_LEVEL_PERMISSIONS = new Set<Permission>([
	"user.space.list",
	"user.session.list",
	"user.taskrun.list",
	"user.usage.read",
	"user.app.list",
	"user.cronjob.list",
	"space.create",
]);

export const isUserLevelPermission = (permission: Permission): boolean =>
	USER_LEVEL_PERMISSIONS.has(permission);

/** A held permission that already covers the checked one. */
const IMPLIED_PERMISSIONS: Partial<Record<Permission, readonly Permission[]>> = {
  "session.prompt.readonly": ["session.prompt.fullaccess"],
  "file.view.filtered": ["file.view"],
};

/** Whether a grant confirms offline access for every requested scope; older APIs omit it. */
export function grantCoversOffline(grant: { offlineScopes?: readonly Permission[] | null }, requested: readonly Permission[]): boolean {
	const offline = grant.offlineScopes ?? [];
	return requested.every((scope) => scopeListHasPermission(offline, scope));
}

/** Implication-aware membership check, mirroring `@cohub/core`. */
export function scopeListHasPermission(
	scopes: readonly Permission[],
	permission: Permission,
): boolean {
	if (scopes.includes(permission)) return true;
	return (IMPLIED_PERMISSIONS[permission] ?? []).some((implies) =>
		scopes.includes(implies),
	);
}

export type SpaceAccess = {
  role: SpaceRole | null;
  permissions: Permission[];
};

export type SpaceAccessPolicy = {
  signed_in_user: SpaceRole | null;
  anonymous_user: SpaceRole | null;
};

/** An App a member gave offline access: its Actions may use these scopes on the Space while nobody is present. */
export type SpaceAppAccessItem = {
  grantId: string;
  app: { id: string; slug: string; title: string };
  grantedBy: PublicUserProfile;
  scopes: Permission[];
  updatedAt: string | null;
};

export type SpaceUsageHourlyStat = {
  bucketStartAt: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  costTotal: number;
  requestCount: number;
  successCount: number;
  errorCount: number;
  models: string[];
};

export type SpaceUsageSummary = {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  costTotal: number;
  requestCount: number;
  successCount: number;
  errorCount: number;
};

export type GenerationUsageHourlyStat = {
  bucketStartAt: Date | string;
  costTotal: number;
  requestCount: number;
  successCount: number;
  errorCount: number;
  models: string[];
  usageTypes: string[];
};

export type GenerationUsageSummary = {
  costTotal: number;
  requestCount: number;
  successCount: number;
  errorCount: number;
};

export type GenerationUsageBlock = {
  hourly: GenerationUsageHourlyStat[];
  summary: GenerationUsageSummary;
};

/** LLM + generation combined. */
export type UsageTotals = {
  totalTokens: number;
  requestCount: number;
  successCount: number;
  errorCount: number;
  costTotal: number;
};

export type SpaceUsageResponse = {
  hourly: SpaceUsageHourlyStat[];
  summary: SpaceUsageSummary;
  /** Generation rollups (image / video / music). Optional for older servers. */
  generation?: GenerationUsageBlock;
  totals: UsageTotals;
  days: number;
};

export type UserActivityQuery = {
  days?: number;
  from?: string | Date;
  to?: string | Date;
};

export type UserActivityRange = {
  from: string;
  to: string;
};

export type UserActivityRankings = {
  llmModels: Array<{
    harness: HarnessKind;
    /** `user` providers and hosts are masked for viewers outside the Space. */
    credential: UsageCredential;
    provider: string;
    host: string | null;
    model: string;
    totalTokens: number;
    requestCount: number;
    costTotal: number;
  }>;
  generationModels: Array<{
    provider: string;
    model: string;
    requestCount: number;
    costTotal: number;
  }>;
  apps: Array<{
    appId: string;
    spaceId: string;
    spaceName: string;
    slug: string;
    title: string;
    status: "published" | "disabled";
    viewCount: number;
  }>;
  attributions?: UsageAttributionRanking[];
};

export type UserActivityResponse = SpaceUsageResponse & {
  range: UserActivityRange;
  rankings: UserActivityRankings;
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
  /** Zeroed for viewers without space-management access. */
  costTotal: number;
  /** Distinct sessions with usage inside the selected range. */
  sessionCount: number;
  lastActiveAt: string | null;
  profile: PublicUserProfile | null;
};

export type SpaceActivityResponse = SpaceUsageResponse & {
  rankings: {
    llmModels: UserActivityRankings["llmModels"];
    generationModels: UserActivityRankings["generationModels"];
    apps: SpaceActivityAppRanking[];
    attributions?: UsageAttributionRanking[];
  };
  contributors: {
    items: SpaceActivityContributor[];
    /** Total space members — independent of the selected range. */
    memberCount: number;
  };
};

export type SpaceOverview = {
  days: number;
  apps: {
    count: number;
    views: number;
    likes: number;
    /** `null` without `space.commerce.view` or when unavailable. */
    revenue: { usd: number; partial: boolean } | null;
  };
  /** `null` without `cronjob.view`. */
  schedules: { active: number; runs: number; failed: number } | null;
};

// ─── Referral types ───

export type ReferralStatus = "pending" | "qualified" | "rewarded" | "expired" | "ineligible" | "capped";

export type ReferralReward = {
  inviterUsd: number;
  inviteeUsd: number;
  /** Days after claiming within which the invitee's first payment qualifies the referral. */
  paymentWindowDays: number;
  minFirstPaymentUsd: number;
};

export type PublicReferral = {
  code: string;
  inviter: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl">;
  reward: ReferralReward;
};

export type ClaimReferralResponse = {
  referralId: string;
  status: ReferralStatus;
};

export type ReferralListItem = {
  id: string;
  status: ReferralStatus;
  claimedAt: string;
  qualifiedAt: string | null;
  rewardedAt: string | null;
  expiresAt: string | null;
  profile: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl"> | null;
};

export type ReferralDashboard = {
  code: string;
  reward: ReferralReward;
  received: {
    id: string;
    status: ReferralStatus;
    claimedAt: string;
    expiresAt: string | null;
    qualifiedAt: string | null;
    inviteeRewardedAt: string | null;
  } | null;
  summary: {
    total: number;
    pending: number;
    qualified: number;
    rewarded: number;
    earnedUsd: number;
  };
  items: ReferralListItem[];
};

// ─── Invitation types ───

export type SpaceInvitationStatus = "active" | "revoked" | "exhausted" | "expired";

export type SpaceInvitation = {
  id: string;
  token: string;
  role: SpaceRole;
  status: SpaceInvitationStatus;
  useCount: number;
  maxUses: number | null;
  createdBy: string;
  createdAt: string;
  /** Null when the invitation never expires. */
  expiresAt: string | null;
  expiresInSeconds: number | null;
};

export type SpaceInvitationLocation = {
  spaceId: string;
  spaceSlug: string | null;
  ownerUsername: string | null;
};

export type SpaceInvitationListOptions = {
  status?: "active" | "all";
  limit?: number;
  cursor?: string | null;
};

export type SpaceInvitationListResponse = SpaceInvitationLocation & {
  items: SpaceInvitation[];
  pageInfo: { nextCursor: string | null; hasMore: boolean };
};

export type CreateInvitationInput = {
  role?: SpaceRole;
  /** Defaults to 7 days; at most 30 days. `null` never expires (not for hosts). */
  ttlSeconds?: number | null;
  maxUses?: number;
};

export type CreateInvitationResponse = SpaceInvitationLocation & SpaceInvitation;

export type InvitationDetail = SpaceInvitationLocation & {
  id: string;
  token: string;
  spaceName: string;
  spaceDescription: string | null;
  spaceAvatarUrl: string | null;
  role: SpaceRole;
  inviter: Pick<UserProfile, "userUuid" | "username" | "displayName" | "avatarUrl">;
  expiresAt: string | null;
  expiresInSeconds: number | null;
  guestAppId: string | null;
  viewerRole: SpaceRole | null;
};

export type AcceptInvitationResponse = SpaceInvitationLocation & {
  ok: true;
  joined: boolean;
  spaceName: string;
  role: SpaceRole;
};

// ─── Reference types ───

export type ReferenceResourceType =
  | "turn"
  | "session"
  | "space"
  | "checkpoint"
  | "file"
  | "app";

/**
 * Resource types usable as a query `source`: they resolve to an owning space to
 * authorize against. `turn` gives the finest precision; session/space roll up.
 * `file` appears only as an edge target, never as a queryable source.
 */
export type ReferenceQueryableType = "turn" | "session" | "space" | "checkpoint";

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

export type ReferenceDirection = "out" | "in" | "both";

export type ReferenceRecord = {
  kind: ReferenceKind;
  sourceType: ReferenceResourceType;
  sourceId: string;
  targetType: ReferenceResourceType;
  targetId: string;
  sourceSpaceId: string;
  sourceSessionId: string | null;
  count: number;
  createdAt: string;
  updatedAt: string;
  meta: Record<string, unknown> | null;
};

export type ReferenceQueryResponse = {
  source: string;
  direction: ReferenceDirection;
  references: ReferenceRecord[];
};

export type ReferenceAggregateGroupBy = "kind" | "targetType" | "target" | "sourceType" | "day";

export type ReferenceAggregateGroup = {
  group: string;
  references: number;
  total: number;
};

export type ReferenceAggregateResponse = {
  space: string;
  groupBy: ReferenceAggregateGroupBy;
  groups: ReferenceAggregateGroup[];
};
