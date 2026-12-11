import { CredentialsRejectedError, requestJson, ServiceResponseError, type ConnectorContext, type ConnectorDefinition } from "./connector.js";
import { DISCORD_API, discordAvatarUrl, type DiscordUser } from "./discord.js";

const getBot = (context: ConnectorContext) => requestJson<DiscordUser>(context, `${DISCORD_API}/users/@me`, { scheme: "Bot" });

export const discordBotConnector: ConnectorDefinition = {
  id: "discord_bot",
  name: "Discord Bot",
  fields: [{ key: "token", secret: true, pattern: /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/ }],
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      const accessToken = fields.token as string;
      try {
        await getBot({ accessToken, settings: {}, fetch, signal });
      } catch (error) {
        if (error instanceof ServiceResponseError && error.status === 401) throw new CredentialsRejectedError("Discord does not recognize this bot token");
        throw error;
      }
      return { accessToken, expiresAt: null };
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const bot = await getBot(context);
    return { accountId: bot.id, label: bot.global_name || bot.username, avatarUrl: discordAvatarUrl(bot) };
  },
  actions: {},
};
