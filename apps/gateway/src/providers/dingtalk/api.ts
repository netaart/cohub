const API = "https://api.dingtalk.com";
const TOKEN_LEAD_MS = 5 * 60 * 1000;

export class DingTalkApiError extends Error {
  override name = "DingTalkApiError";
  constructor(readonly status: number, readonly code: string, message: string) {
    super(`DingTalk ${status}: ${message}`);
  }

  get client() {
    return this.status >= 400 && this.status < 500 && this.status !== 429;
  }
}

export type DingTalkCredentials = { clientId: string; clientSecret: string };

export class DingTalkApi {
  private token: { value: string; expiresAt: number } | null = null;
  private pending: Promise<string> | null = null;

  constructor(readonly credentials: DingTalkCredentials) {}

  get robotCode() {
    return this.credentials.clientId;
  }

  private async request<T>(path: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json; charset=utf-8", ...headers },
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(15_000),
    });
    const reply = await response.json().catch(() => null) as (T & { code?: string; message?: string }) | null;
    if (!response.ok) throw new DingTalkApiError(response.status, reply?.code ?? "", reply?.message || reply?.code || `HTTP ${response.status}`);
    return reply as T;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - TOKEN_LEAD_MS > Date.now()) return this.token.value;
    this.pending ??= this.request<{ accessToken: string; expireIn: number }>("/v1.0/oauth2/accessToken", {
      appKey: this.credentials.clientId,
      appSecret: this.credentials.clientSecret,
    }).then((issued) => {
      this.token = { value: issued.accessToken, expiresAt: Date.now() + issued.expireIn * 1000 };
      return issued.accessToken;
    }).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async acceptsCredentials(): Promise<boolean> {
    this.token = null;
    try {
      await this.accessToken();
      return true;
    } catch (error) {
      if (error instanceof DingTalkApiError && error.client) return false;
      throw error;
    }
  }

  async call<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>(path, body, { "x-acs-dingtalk-access-token": await this.accessToken() });
  }

  openStream(topics: string[], signal?: AbortSignal) {
    return this.request<{ endpoint: string; ticket: string }>("/v1.0/gateway/connections/open", {
      clientId: this.credentials.clientId,
      clientSecret: this.credentials.clientSecret,
      ua: "cohub-gateway",
      subscriptions: topics.map((topic) => ({ type: "CALLBACK", topic })),
    }, {}, signal);
  }

  async downloadUrl(downloadCode: string) {
    const { downloadUrl } = await this.call<{ downloadUrl?: string }>("/v1.0/robot/messageFiles/download", { downloadCode, robotCode: this.robotCode });
    return downloadUrl?.startsWith("https://") ? downloadUrl : null;
  }

  async send(chat: string, msgKey: string, msgParam: Record<string, unknown>) {
    const [kind, ...rest] = chat.split(":");
    const id = rest.join(":");
    const common = { robotCode: this.robotCode, msgKey, msgParam: JSON.stringify(msgParam) };
    if (kind === "group") return this.call<{ processQueryKey: string }>("/v1.0/robot/groupMessages/send", { ...common, openConversationId: id });
    if (kind === "user") return this.call<{ processQueryKey: string }>("/v1.0/robot/oToMessages/batchSend", { ...common, userIds: [id] });
    throw new Error(`Not a DingTalk chat: ${chat}`);
  }
}
