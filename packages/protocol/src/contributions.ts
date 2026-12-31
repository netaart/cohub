export const CONTRIBUTION_SYNC_JOB = "contributions.sync";
export const CONTRIBUTIONS_UPDATED_EVENT = "billing.contributions.updated";

export type ContributionPeriod = "7d" | "30d" | "all";
export type ContributionPeer = "user" | "space";
export type ContributionQuery = {
  period?: ContributionPeriod;
  direction?: "sent" | "received";
  filter?: ContributionPeer;
  limit?: number;
  offset?: number;
};

export type ContributionGroup = {
  kind: ContributionPeer;
  id: string;
  name: string | null;
  username: string | null;
  avatarUrl: string | null;
  amountUsd: number;
  count: number;
  lastAt: string;
};

export type ContributionPage = {
  amountUsd: number;
  count: number;
  users: number;
  spaces: number;
  items: ContributionGroup[];
  nextOffset: number | null;
};

export type ContributionHistory = {
  items: { source: "gift" | "transfer" | "checkout"; amountUsd: number; settledAt: string }[];
  nextOffset: number | null;
};
