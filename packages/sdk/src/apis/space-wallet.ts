import { contributionPath } from "../contributions.js";
import type {
  ContributionHistory,
  ContributionPage,
  ContributionQuery,
  BillingCatalogProduct,
  BillingCheckoutResult,
  SpaceWalletActivityPage,
  SpaceWalletFunding,
  SpaceWalletSummary,
  SpaceWalletTransferStatus,
} from "../types.js";
import type { HttpTransport } from "../transport.js";

export class SpaceWalletApi {
  constructor(private readonly transport: HttpTransport, private readonly spaceId: string) {}

  get() {
    return this.transport.request<SpaceWalletSummary>(`/api/spaces/${this.spaceId}/wallet`);
  }

  catalog() {
    return this.transport.request<{ supported: boolean; paymentAvailable: boolean; products: BillingCatalogProduct[] }>(`/api/spaces/${this.spaceId}/wallet/catalog`);
  }

  funding() {
    return this.transport.request<SpaceWalletFunding>(`/api/spaces/${this.spaceId}/wallet/funding`);
  }

  contributions(options: Pick<ContributionQuery, "period" | "limit" | "offset"> = {}) {
    return this.transport.request<ContributionPage>(contributionPath(`/api/spaces/${this.spaceId}/wallet`, options));
  }

  contributionHistory(options: Pick<ContributionQuery, "period" | "limit" | "offset"> & { peerId: string }) {
    return this.transport.request<ContributionHistory>(contributionPath(`/api/spaces/${this.spaceId}/wallet`, options));
  }

  activities(cursor?: string | null) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return this.transport.request<SpaceWalletActivityPage>(`/api/spaces/${this.spaceId}/wallet/activities${query}`);
  }

  createOrder(input: { id: string; productKey: string; returnPath?: string; appId?: string }) {
    return this.transport.request<{ checkout: BillingCheckoutResult; orderId: string }>(`/api/spaces/${this.spaceId}/wallet/orders`, {
      method: "POST", body: JSON.stringify(input),
    });
  }

  confirmOrder(orderId: string) {
    return this.transport.request<{ settled: boolean; pending: boolean }>(`/api/spaces/${this.spaceId}/wallet/orders/${encodeURIComponent(orderId)}`);
  }

  transfer(input: { id: string; amountUsd: number; appId?: string }) {
    return this.transport.request<SpaceWalletTransferStatus>(`/api/spaces/${this.spaceId}/wallet/transfers`, {
      method: "POST", body: JSON.stringify(input),
    });
  }

  getTransfer(id: string) {
    return this.transport.request<SpaceWalletTransferStatus>(`/api/spaces/${this.spaceId}/wallet/transfers/${encodeURIComponent(id)}`);
  }
}
