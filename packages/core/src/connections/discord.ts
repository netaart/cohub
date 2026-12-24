import * as z from "zod";
import { defineAction, requestJson, ServiceResponseError, type ConnectorContext, type ConnectorDefinition } from "./connector.js";

export const DISCORD_API = "https://discord.com/api/v10";
const API = DISCORD_API;
const CDN = "https://cdn.discordapp.com";

export const snowflake = z.string().regex(/^\d{17,20}$/, "must be a Discord id (a 17-20 digit snowflake)");

export type DiscordUser = {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  email?: string | null;
};

type DiscordGuild = {
  id: string;
  name: string;
  icon: string | null;
  owner: boolean;
};

type DiscordMember = {
  nick: string | null;
  roles: string[];
  joined_at: string;
  pending?: boolean;
};

export const discordAvatarUrl = (user: Pick<DiscordUser, "id" | "avatar">) => user.avatar
  ? `${CDN}/avatars/${user.id}/${user.avatar}.png?size=128`
  : `${CDN}/embed/avatars/${Number((BigInt(user.id) >> 22n) % 6n)}.png`;

const getMe = (context: ConnectorContext) => requestJson<DiscordUser>(context, `${API}/users/@me`);

export const discordConnector: ConnectorDefinition = {
  id: "discord",
  name: "Discord",
  fields: [],
  auth: {
    type: "oauth",
    endpoints: () => ({
      authorizeUrl: "https://discord.com/oauth2/authorize",
      tokenUrl: "https://discord.com/api/oauth2/token",
      revokeUrl: "https://discord.com/api/oauth2/token/revoke",
    }),
    tokenRequest: "basic-form",
    pkce: true,
    appRedirectUri: (clientId) => `discord-${clientId}:/authorize/callback`,
  },
  scopes: {
    required: ["identify"],
    default: ["identify", "guilds", "guilds.members.read"],
    supported: ["identify", "email", "guilds", "guilds.members.read"],
  },
  exclusive: true,
  async identify(context) {
    const user = await getMe(context);
    return { accountId: user.id, label: user.global_name || user.username, avatarUrl: discordAvatarUrl(user) };
  },
  actions: {
    get_me: defineAction({
      description: "The connected Discord user. `email` is included with the email scope.",
      effect: "read",
      scopes: ["identify"],
      input: z.object({}),
      async run(context) {
        const user = await getMe(context);
        return {
          id: user.id,
          username: user.username,
          globalName: user.global_name,
          avatarUrl: discordAvatarUrl(user),
          ...(user.email !== undefined ? { email: user.email } : {}),
        };
      },
    }),
    list_guilds: defineAction({
      description: "Servers the user is in, up to 200.",
      effect: "read",
      scopes: ["guilds"],
      input: z.object({}),
      async run(context) {
        const guilds = await requestJson<DiscordGuild[]>(context, `${API}/users/@me/guilds?limit=200`);
        return {
          guilds: guilds.map((guild) => ({
            id: guild.id,
            name: guild.name,
            iconUrl: guild.icon ? `${CDN}/icons/${guild.id}/${guild.icon}.png?size=128` : null,
            owner: guild.owner,
          })),
        };
      },
    }),
    get_guild_member: defineAction({
      description: "The user's membership in a server, or `member: null` when they are not in it. `pending` is true until they pass the server's membership screening.",
      effect: "read",
      scopes: ["guilds.members.read"],
      input: z.object({ guildId: snowflake }),
      async run(context, input) {
        try {
          const member = await requestJson<DiscordMember>(context, `${API}/users/@me/guilds/${input.guildId}/member`);
          return {
            member: {
              nick: member.nick,
              roles: member.roles,
              joinedAt: member.joined_at,
              pending: member.pending ?? false,
            },
          };
        } catch (error) {
          // Discord answers 404 (Unknown Guild) when the user is not in the server.
          if (error instanceof ServiceResponseError && error.status === 404) return { member: null };
          throw error;
        }
      },
    }),
  },
};
