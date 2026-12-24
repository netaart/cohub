import { CredentialsRejectedError, fetchJson, requestJson, ServiceResponseError, type ConnectorDefinition } from "./connector.js";

const API = "https://api.sgroup.qq.com";
const TOKEN_URL = "https://bots.qq.com/app/getAppAccessToken";
const DEFAULT_TOKEN_TTL_SEC = 7200;

type QQBot = { id?: string; username?: string; avatar?: string };

export const qqBotConnector: ConnectorDefinition = {
  id: "qq_bot",
  name: "QQ Bot",
  fields: [
    { key: "appId", secret: false, pattern: /^\d{5,20}$/, placeholder: "102012345" },
    { key: "clientSecret", secret: true, pattern: /^[A-Za-z0-9]{8,128}$/ },
  ],
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      const { response, body } = await fetchJson({ fetch, signal }, TOKEN_URL, {
        method: "POST",
        body: { appId: fields.appId, clientSecret: fields.clientSecret },
      });
      const data = (body && typeof body === "object" ? body : {}) as { access_token?: unknown; expires_in?: unknown; message?: unknown };
      const message = typeof data.message === "string" && data.message ? data.message : `HTTP ${response.status}`;
      if (response.status >= 500 || response.status === 429) throw new ServiceResponseError(response.status, message, body);
      if (!response.ok || typeof data.access_token !== "string" || !data.access_token) throw new CredentialsRejectedError(message);
      const ttl = Number(data.expires_in);
      return { accessToken: data.access_token, expiresAt: Date.now() + (ttl > 0 ? ttl : DEFAULT_TOKEN_TTL_SEC) * 1000 };
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const bot = await requestJson<QQBot>(context, `${API}/users/@me`, { scheme: "QQBot" });
    const appId = context.settings.appId as string;
    return { accountId: appId, label: bot.username || appId, avatarUrl: bot.avatar || null };
  },
  actions: {},
  events: {
    message: { description: "A message someone sent the bot: a direct message, or one that mentions it in a group or channel.", scopes: [] },
  },
};
