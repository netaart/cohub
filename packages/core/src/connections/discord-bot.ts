import * as z from "zod";
import { CredentialsRejectedError, defineAction, requestJson, ServiceResponseError, type ConnectorContext, type ConnectorDefinition } from "./connector.js";
import { DISCORD_API, discordAvatarUrl, snowflake, type DiscordUser } from "./discord.js";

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
  actions: {
    send_message: defineAction({
      description: "Send a message as the bot to a channel or thread it can post in. User mentions ping; @everyone, @here and role mentions do not.",
      effect: "write",
      scopes: [],
      input: z.object({
        channelId: snowflake.describe("The channel or thread id"),
        content: z.string().min(1).max(2000),
        replyTo: snowflake.optional().describe("A message in that channel to reply to"),
      }),
      async run(context, input) {
        const message = await requestJson<{ id: string; channel_id: string }>(context, `${DISCORD_API}/channels/${input.channelId}/messages`, {
          scheme: "Bot",
          method: "POST",
          body: {
            content: input.content,
            allowed_mentions: { parse: ["users"] },
            ...(input.replyTo ? { message_reference: { message_id: input.replyTo, fail_if_not_exists: false } } : {}),
          },
        });
        return { messageId: message.id, channelId: message.channel_id };
      },
    }),
  },
};
