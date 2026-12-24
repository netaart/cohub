import type { HttpTransport } from "../transport.js";
import type { Gift, GiftCatalog, GiftCreateInput, GiftPage } from "../types.js";

export class GiftsApi {
  constructor(private readonly transport: HttpTransport) {}

  catalog() {
    return this.transport.request<GiftCatalog>("/api/gifts/catalog");
  }

  list(cursor?: string | null) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return this.transport.request<GiftPage>(`/api/gifts${query}`);
  }

  /** Reuse `id` to retry an uncertain request; the same gift comes back without a second charge. */
  create(input: GiftCreateInput) {
    return this.transport.request<Gift>("/api/gifts", { method: "POST", body: JSON.stringify(input) });
  }

  get(id: string) {
    return this.transport.request<Gift>(`/api/gifts/${encodeURIComponent(id)}`);
  }

  claim(id: string, code: string) {
    return this.transport.request<Gift>(`/api/gifts/${encodeURIComponent(id)}/claim`, { method: "POST", body: JSON.stringify({ code }) });
  }

  reclaim(id: string) {
    return this.transport.request<Gift>(`/api/gifts/${encodeURIComponent(id)}/reclaim`, { method: "POST" });
  }
}
