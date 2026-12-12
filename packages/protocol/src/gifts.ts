export const GIFT_MESSAGE_MAX_LENGTH = 280;
export const GIFT_RECOVER_JOB = "gift.recover";
export const GIFT_RECOVER_ATTEMPTS = 9;
export const GIFT_COMPLETE_ATTEMPTS = 6;

export type GiftTier = {
  productKey: string;
  amountUsd: number;
  priceUsd: number;
};

export type GiftCatalog = {
  available: boolean;
  checkout: boolean;
  tiers: GiftTier[];
  allowanceUsd: number | null;
};

export type GiftState = "pending" | "available" | "claimed" | "reclaimed" | "refunded";

export type GiftUser = {
  userId: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
};

export type Gift = {
  id: string;
  amountUsd: number;
  message: string | null;
  state: GiftState;
  kind: "link" | "direct";
  sender: GiftUser | null;
  recipient: GiftUser | null;
  createdAt: string;
  claimedAt: string | null;
  url: string | null;
  viewer: "sender" | "recipient" | null;
};

export type GiftPage = {
  items: Gift[];
  nextCursor: string | null;
};

export type GiftCreateInput = {
  id: string;
  productKey: string;
  message?: string;
  recipient?: string;
};

export type GiftRecoverJobData = {
  requestId: string;
  userId: string;
  codeId: string;
  trace?: Record<string, unknown>;
};

export const giftClaimPath = (id: string, code: string) => `/gifts/${encodeURIComponent(id)}#${encodeURIComponent(code)}`;
