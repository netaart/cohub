import { tagUsageReason } from "../model-usage/reason.js";

export const spaceWalletCustomerId = (spaceId: string) => `cohub:space-wallet:${spaceId}`;

export function walletActorReason(userId: string, reason: string | undefined): string {
  return tagUsageReason({ actorUserId: userId }, reason);
}
