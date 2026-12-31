/**
 * Provider credit-summary payload kept for hosted billing compatibility.
 * The provider may return additional fields; they are preserved on the raw
 * payload but not part of the public contract.
 */
export type BillingCreditSummaryRaw = {
  token_type: string;
  available_balance: number;
  open_overage_balance: number;
  net_balance: number;
  global_available_balance?: number;
};

/**
 * Provider benefit grant kept for hosted billing compatibility. The provider
 * may return additional fields; they are preserved on the raw payload but not
 * part of the public contract.
 */
export type BillingActiveBenefitRaw = {
  grant_id: string;
  benefit_id: string;
  benefit_key: string;
  benefit_name: string;
  benefit_type: "feature";
  config: {
    metadata: Record<string, string | number | boolean>;
  };
  source_type: string;
  source_id: string;
  granted_at: string;
  effective_at: string;
  expires_at: string | null;
};

/** Provider consume response kept for hosted billing compatibility. */
export type BillingConsumeCreditsResponseRaw = {
  overage?: unknown;
};

export const COHUB_BILLING_TOKEN_TYPES = {
  usdMicroCent: "usd_micro_cent",
  cohubCredit: "cohub_credit",
} as const;

export const COHUB_BILLING_CREDIT_UNITS = {
  usdMicroCent: {
    tokenType: COHUB_BILLING_TOKEN_TYPES.usdMicroCent,
    displayCurrency: "USD",
    displayUnit: "micro-cent",
    unitToUsd: 0.00000001,
    unitsPerUsd: 100_000_000,
    usdDecimalPlaces: 8,
  },
  cohubCredit: {
    tokenType: COHUB_BILLING_TOKEN_TYPES.cohubCredit,
    displayCurrency: null,
    displayUnit: "credit",
    unitToUsd: 0,
    unitsPerUsd: 0,
    usdDecimalPlaces: 0,
  },
} as const;

export const COHUB_BILLING_USAGE_TYPES = {
  generation: "generation",
  generationLlm: "generation.llm",
  generationLlmRaw: "generation.llm.raw",
  generationDecision: "generation.decision",
  generationImage: "generation.image",
  generationVideo: "generation.video",
  generationAudio: "generation.audio",
  generation3d: "generation.3d",
  sandboxCompute: "sandbox.compute",
  spaceStorage: "space.storage",
  workConsumption: "work.consumption",
  appDomain: "app.domain",
  giftSend: "gift.send",
} as const;

export const COHUB_BILLING_BENEFITS = {
  referralInviterCredit: "referral_inviter_credit",
  referralInviteeCredit: "referral_invitee_credit",
  proModelDiscount: "pro_model_discount_v1",
  maxModelDiscount: "max_model_discount_v1",
} as const;

export const COHUB_BILLING_FEATURES = {
  generationAccess: "generation.access",
  sandboxAccess: "sandbox.access",
  sandboxSpecBoost: "sandbox.spec.boost",
  sandboxSpecUltra: "sandbox.spec.ultra",
  spaceStorageMaxBytes: "space.storage.max_bytes",
  spaceModsMax: "space.mods.max",
  spaceCommerce: "space.commerce",
  // Billing-provider feature keys are stored identifiers on purchased
  // entitlements; the work-era key stays frozen so existing grants keep resolving.
  workPublishHideCohubBar: "work.publish.hide_cohub_bar",
} as const;

export type CohubBillingTokenType =
  typeof COHUB_BILLING_TOKEN_TYPES[keyof typeof COHUB_BILLING_TOKEN_TYPES]
  | (string & {});

export type CohubBillingUsageType =
  typeof COHUB_BILLING_USAGE_TYPES[keyof typeof COHUB_BILLING_USAGE_TYPES]
  | (string & {});

export type CohubBillingFeatureKey =
  typeof COHUB_BILLING_FEATURES[keyof typeof COHUB_BILLING_FEATURES]
  | (string & {});

export type BillingUserRef = {
  userId: string;
};

export type BillingActiveBenefit = {
  benefitKey: string;
  enabled: boolean;
  metadata: Record<string, string | number | boolean>;
  grantId?: string | null;
};

/** A quota token balance in raw units (e.g. seconds), net of open overage. */
export type BillingQuotaStatus = {
  tokenType: string;
  balance: number;
  grants: Array<{ benefitName: string | null; remaining: number; original: number | null; expiresAt: string | null }>;
};

export type BillingQuotaConsumeInput = BillingUserRef & {
  tokenType: string;
  /** Positive whole raw units. */
  amount: number;
  usageType: CohubBillingUsageType;
  sourceId: string;
  operationId: string;
  reason?: string;
};

export type BillingQuotaReversalInput = BillingUserRef & {
  tokenType: string;
  originalOperationId: string;
  operationId: string;
  amount: number;
  reason: string;
};

export type BillingReferralRewardInput = BillingUserRef & {
  referralId: string;
  side: "inviter" | "invitee";
  operationId: string;
  expectedAmountUsd: number;
};

export type BillingReferralRewardResult = {
  amountUsd: number;
  benefitKey: string;
  grantId: string;
  transactionId: string;
};

export type BillingProviderKind = "disabled" | "talesofai";

export type BillingPluginStatus = {
  provider: BillingProviderKind;
  configured: boolean;
  reason?: string;
};

export type BillingCreditBalance = {
  tokenType: string;
  availableBalance: number;
  openOverageBalance: number;
  netBalance: number;
  raw: BillingCreditSummaryRaw;
};

export type BillingCreditUnit = {
  tokenType: string;
  /** `null` marks a non-monetary virtual unit (e.g. `cohub_credit`). */
  displayCurrency: string | null;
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
  /** Null/absent means the provider did not report global grant availability. */
  globalAvailableUsd?: number | null;
  groups: BillingCreditExpiryGroup[];
};

export type BillingProductKind = "plan" | "addon";

export type BillingProductBillingInterval = "monthly" | "quarterly" | "yearly" | "one_time" | "other";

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

/**
 * Campaign a product participates in, independent of the viewer. Lets
 * anonymous and ineligible visitors see the incentive that exists, while
 * {@link BillingCatalogProduct.offer} stays the only source of a real price.
 */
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
  /** Viewer-independent campaign the product is part of, if any. */
  promotion: BillingProductPromotion | null;
  /** User-specific automatic offer. Base pricing remains unchanged. */
  offer: BillingDiscountOffer | null;
  display: BillingProductDisplay;
  isDefaultPlan: boolean;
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

export type BillingCatalog = BillingUserRef & {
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

export type BillingHistoryListInput = BillingUserRef & {
  createCustomer?: boolean;
  page?: number;
  limit?: number;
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

export type BillingSubscriptionHistoryList = BillingUserRef & {
  billing: BillingPluginStatus;
  page: number;
  limit: number;
  items: BillingSubscriptionHistoryStatus[];
  pagination: BillingHistoryPagination;
};

export type BillingCheckoutInput = BillingUserRef & {
  purchaseId?: string;
  walletCheckout?: { id: string; actorUserId: string; spaceId: string; app?: { id: string; versionId?: string } };
  productKey: string;
  returnUrl?: string;
  promotionCode?: string;
  offer?: BillingDiscountOfferRef;
};

export type BillingPromotionCodePreviewInput = BillingUserRef & {
  productKey: string;
  promotionCode: string;
};

export type BillingPromotionCodePreview = BillingUserRef & {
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

export type BillingCheckoutResult = BillingUserRef & {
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

/**
 * Server-confirmed state of a checkout that just returned to the app. The
 * outcome is only trusted once the provider reports the order/subscription as
 * settled; the URL alone never carries that promise.
 */
export type BillingCheckoutConfirmation = {
  checkoutUrl?: string | null;
  canRestart?: boolean;
  productKey: string;
  /** `true` when the order/subscription reached a paid (or live) terminal state. */
  settled: boolean;
  /** Provider status when settled, e.g. `paid` for an order or `active` for a subscription. */
  status: string | null;
  /** Whether the record is still awaiting payment (vs. failed/canceled, which also settle as `!settled`). */
  pending: boolean;
  productName: string | null;
};


export type BillingRedemptionInput = BillingUserRef & {
  code: string;
};

export type BillingRedemptionResult = BillingUserRef & {
  billing: BillingPluginStatus;
  redeemed: boolean;
  codeId?: string | null;
  message: string | null;
  redemptionRecordId: string | null;
  itemCount: number;
};

export type BillingFeatureEntitlement = {
  key: string;
  enabled: boolean;
  metadata: Record<string, string | number | boolean>;
  grants: BillingActiveBenefitRaw[];
};

export type BillingAccountState = BillingUserRef & {
  credits: BillingCreditBalance[];
  entitlements: BillingFeatureEntitlement[];
};

export type BillingUsagePreflightInput = BillingUserRef & {
  estimatedAmountUsd: number;
  usageType: CohubBillingUsageType;
  tokenType?: CohubBillingTokenType;
};

/**
 * Advisory balance check only. This does not reserve credits; callers must still
 * handle recordUsage returning "overage".
 */
export type BillingUsagePreflight = {
  allowed: boolean;
  tokenType: string;
  estimatedAmountUsd: number;
  availableBalance: number;
  netBalance: number;
  shortfall: number;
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
};

export const BILLING_BALANCE_ACTIVITY_FILTERS = ["usage", "grant", "refund"] as const;
export type BillingBalanceActivityFilter = (typeof BILLING_BALANCE_ACTIVITY_FILTERS)[number];

export type BillingBalanceActivityList = BillingUserRef & {
  billing: BillingPluginStatus;
  tokenType: string;
  unit: BillingCreditUnit;
  limit: number;
  items: BillingBalanceActivity[];
  nextCursor: string | null;
};

export type BillingBalanceActivityListInput = BillingUserRef & {
  createCustomer?: boolean;
  tokenType?: CohubBillingTokenType;
  cursor?: string | null;
  limit?: number;
  filter?: BillingBalanceActivityFilter;
  /** Quota tokens whose fully covered usage appears in the feed at no charge. */
  quotaTokenTypes?: readonly string[];
  usageType?: CohubBillingUsageType;
};

export type BillingCreditGrantScope = "available" | "all" | "none";

export type BillingCreditGrantKind = "purchased" | "plan_period" | "manual" | "promo";

export type BillingUsageRecordInput = BillingUserRef & {
  amountUsd: number;
  usageType: CohubBillingUsageType;
  sourceId: string;
  operationId: string;
  tokenType?: CohubBillingTokenType;
  reason?: string;
};

export type BillingUsageRecordResult = {
  tokenType: string;
  amountUsd: number;
  status: "disabled" | "skipped" | "recorded" | "overage";
  response: BillingConsumeCreditsResponseRaw | null;
};

export type BillingCreditDenomination = {
  key: string;
  amountUsd: number;
};

export type BillingCreditGrantInput = BillingUserRef & {
  benefitKey: string;
  sourceId: string;
  operationId: string;
  reason: string;
};

export type BillingTransactionTotals = {
  grantUsd: number;
  consumeUsd: number;
  reversalUsd: number;
  sourceId?: string | null;
};

export type BillingUsageConsumption = {
  amountUsd: number;
  reversedUsd: number;
};

export type BillingUsageReversalInput = BillingUserRef & {
  originalOperationId: string;
  operationId: string;
  amountUsd: number;
  reason: string;
};

export type BillingFeatureEntitlementInput = BillingUserRef & {
  featureKey: CohubBillingFeatureKey;
};

export type BillingFeatureLimitInput = BillingFeatureEntitlementInput & {
  quantity: number;
  metadataKey?: string;
  fallbackLimit?: number;
  missingEntitlementPolicy?: "allow" | "deny";
};

export type BillingFeatureLimitCheck = {
  allowed: boolean;
  quantity: number;
  limit: number | null;
  unlimited: boolean;
  entitlement: BillingFeatureEntitlement | null;
};

/**
 * A single purchase result for a business-scoped credit pack.
 */
export type BusinessCreditConsumeStatus =
  | "consumed"
  | "insufficient"
  | "disabled";

export type BusinessCreditConsumeInput = BillingUserRef & {
  /** Positive integer amount of virtual credits to consume. */
  amount: number;
  /** Client-generated idempotency key; reuse to safely retry the same consume. */
  operationId: string;
  /** Stable id of the consuming work, recorded as the billing usage `source_id`. */
  sourceId: string;
  reason?: string;
};

export type BusinessCreditConsumeResult = {
  userId: string;
  status: BusinessCreditConsumeStatus;
  amount: number;
  remaining: number;
  shortfall: number | null;
};

/**
 * Business-scoped billing operations for a single billing business (e.g. a
 * Cohub Space). Shares the same credit mapping helpers and declarations as
 * the platform {@link BillingOperations}, but is bound to one business key and
 * exposes only the subset needed for space commerce: entitlement lookups,
 * credit status, and credit consumption.
 */
export interface BusinessBillingOperations {
  readonly status: BillingPluginStatus;
  readonly businessKey: string;
  getEntitlements(input: BillingUserRef): Promise<BillingAccountState>;
  getCreditStatus(input: BillingUserRef): Promise<BillingCreditStatus>;
  consume(input: BusinessCreditConsumeInput): Promise<BusinessCreditConsumeResult>;
}

export type BillingPayment = {
  userId: string;
  paidAt: Date;
  productKey: string;
  paidAmountUsd: number | null;
};

export type BillingGiftProduct = {
  productKey: string;
  name: string;
  amountUsd: number;
  priceUsd: number;
};

export type BillingGiftCatalog = {
  products: BillingGiftProduct[];
  payment: BillingPaymentStatus;
};

export type BillingRedemptionCodeStatus = "draft" | "active" | "revoked" | "archived";

export type BillingRedemptionCodeMeta = Record<string, string | number>;

export type BillingRedemptionCode = {
  id: string;
  status: BillingRedemptionCodeStatus;
  redeemedCount: number;
  meta: BillingRedemptionCodeMeta;
  revokeReasonCode: string | null;
  createdAt: string;
};

export type BillingCodeRedemption = {
  codeId: string;
  userId: string;
  orderIds: string[];
  redeemedAt: string;
};

export type ContributionWindow = { from?: string; to: string; page: number };
export type BillingWalletCredit = {
  id: string;
  customerId: string;
  source: "manual" | "order";
  sourceId: string;
  operationId: string | null;
  reason: string | null;
  amount: number;
  createdAt: string;
};
export type BillingWalletOrder = {
  id: string;
  customerId: string;
  userId: string;
  actorUserId: string;
  spaceId: string;
  appId: string | null;
  paidAt: string;
  refunded: boolean;
};

export type BillingWebhookEvent = {
  id: string;
  type: string;
  /** Set when the event is a paid charge by a personal-business customer. */
  payment: BillingPayment | null;
};

export type ApplePurchaseScope = BillingUserRef & { appId: string };

export type AppleReceipt = {
  receiptId: string;
  finishAllowed: boolean;
  rejected: boolean;
};

export interface BillingOperations {
  getAppleCatalog(input: ApplePurchaseScope): Promise<{
    accountToken: string | null;
    products: { id: string; sku: string; months: number | null; purchasable: boolean }[];
  }>;
  prepareApplePurchase(input: ApplePurchaseScope & { productId: string; requestId: string }): Promise<{
    accountToken: string;
    sku: string;
    manageSubscription: boolean;
  }>;
  submitApplePurchase(input: ApplePurchaseScope & { signedTransaction: string }): Promise<AppleReceipt>;
  getAppleReceipt(input: ApplePurchaseScope & { receiptId: string }): Promise<AppleReceipt>;
  readonly status: BillingPluginStatus;
  ensureCustomer(input: BillingUserRef): Promise<BillingUserRef>;
  getState(input: BillingUserRef): Promise<BillingAccountState>;
  getActiveBenefits(input: BillingUserRef): Promise<BillingActiveBenefit[]>;
  getQuotaStatus(input: BillingUserRef & { tokenType: string; grants?: boolean }): Promise<BillingQuotaStatus>;
  /** Raw-unit consume; `overage` is the part the balance did not cover. */
  consumeQuota(input: BillingQuotaConsumeInput): Promise<{ amount: number; overage: number }>;
  reverseQuota(input: BillingQuotaReversalInput): Promise<{ amount: number; overageCancelled: number }>;
  getCreditStatus(input: BillingUserRef & { tokenType?: CohubBillingTokenType; createCustomer?: boolean; grants?: BillingCreditGrantScope }): Promise<BillingCreditStatus>;
  listCreditGrants(input: BillingUserRef & { grantKind: BillingCreditGrantKind; tokenType?: CohubBillingTokenType }): Promise<BillingCreditGrantStatus[]>;
  getCatalog(input?: BillingUserRef): Promise<BillingCatalog>;
  previewPromotionCode(input: BillingPromotionCodePreviewInput): Promise<BillingPromotionCodePreview>;
  listSubscriptions(input: BillingHistoryListInput): Promise<BillingSubscriptionHistoryList>;
  purchaseAddon(input: BillingCheckoutInput): Promise<BillingCheckoutResult>;
  createSubscription(input: BillingCheckoutInput): Promise<BillingCheckoutResult>;
  listGiftRedemptions(input: ContributionWindow): Promise<{ items: BillingCodeRedemption[]; hasMore: boolean }>;
  listWalletCredits(input: ContributionWindow): Promise<{ items: BillingWalletCredit[]; hasMore: boolean }>;
  getWalletOrder(orderId: string): Promise<BillingWalletOrder | null>;
  listWalletRefunds(input: ContributionWindow): Promise<{ items: BillingWalletOrder[]; hasMore: boolean }>;
  confirmSpaceWalletOrder(input: BillingUserRef & { requestId: string; actorUserId: string; spaceId: string }): Promise<{ settled: boolean; pending: boolean }>;
  resolveCheckoutConfirmation(input: BillingUserRef & { productKey: string; checkoutId: string }): Promise<BillingCheckoutConfirmation>;
  cancelSubscriptionCheckout(input: BillingUserRef & { subscriptionId: string }): Promise<BillingSubscriptionHistoryStatus>;
  getSubscription(input: BillingUserRef & { subscriptionId: string }): Promise<BillingSubscriptionHistoryStatus>;
  getSubscriptionPaymentAction(input: BillingUserRef & { subscriptionId: string }): Promise<{ checkoutUrl: string | null; reason: string | null }>;
  cancelSubscriptionAutoRenew(input: BillingUserRef & { subscriptionId: string }): Promise<BillingSubscriptionHistoryStatus>;
  redeemCode(input: BillingRedemptionInput): Promise<BillingRedemptionResult>;
  getGiftCatalog(): Promise<BillingGiftCatalog>;
  resolveGiftProduct?(productKey: string): Promise<BillingGiftProduct | null>;
  createRedemptionCode(input: { name: string; meta: BillingRedemptionCodeMeta; allowedUserIds?: string[] }): Promise<{ codeId: string; code: string }>;
  getRedemptionCode(codeId: string): Promise<BillingRedemptionCode | null>;
  findRedemptionCodes(meta: BillingRedemptionCodeMeta): Promise<BillingRedemptionCode[]>;
  updateRedemptionCodeMeta(input: { codeId: string; meta: BillingRedemptionCodeMeta }): Promise<void>;
  addRedemptionCodeItem(input: { codeId: string; productKey: string; operationId: string }): Promise<void>;
  activateRedemptionCode(codeId: string): Promise<void>;
  revokeRedemptionCode(input: { codeId: string; reason: string; reasonCode?: string }): Promise<void>;
  getCodeRedemption(codeId: string): Promise<BillingCodeRedemption | null>;
  findOrderRedemption(input: BillingUserRef & { orderId: string }): Promise<BillingCodeRedemption | null>;
  hasPaid(input: BillingUserRef): Promise<boolean>;
  getPaymentAmountUsd(payment: BillingPayment): Promise<number>;
  grantReferralReward(input: BillingReferralRewardInput): Promise<BillingReferralRewardResult>;
  preflightUsage(input: BillingUsagePreflightInput): Promise<BillingUsagePreflight>;
  recordUsage(input: BillingUsageRecordInput): Promise<BillingUsageRecordResult>;
  listCreditDenominations(input: { keyPrefix: string }): Promise<BillingCreditDenomination[]>;
  grantCredits(input: BillingCreditGrantInput): Promise<{ amountUsd: number }>;
  sumTransactions(input: BillingUserRef & { operationId?: string; usageType?: string }): Promise<BillingTransactionTotals>;
  getUsageConsumption(input: BillingUserRef & { operationId: string }): Promise<BillingUsageConsumption | null>;
  reverseUsage(input: BillingUsageReversalInput): Promise<{ amountUsd: number }>;
  listBalanceActivities(input: BillingBalanceActivityListInput): Promise<BillingBalanceActivityList>;
  getFeatureEntitlement(input: BillingFeatureEntitlementInput): Promise<BillingFeatureEntitlement | null>;
  checkFeatureLimit(input: BillingFeatureLimitInput): Promise<BillingFeatureLimitCheck>;
}
