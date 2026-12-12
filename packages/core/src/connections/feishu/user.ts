import * as z from "zod";
import { defineAction, type ConnectorActionDefinition, type ConnectorDefinition } from "../connector.js";
import { FEISHU_APP_FIELDS, feishuData, feishuHosts } from "./api.js";
import { baseActions } from "./base.js";
import { calendarActions } from "./calendar.js";
import { docsActions } from "./docs.js";
import { driveActions } from "./drive.js";
import { minutesActions } from "./minutes.js";
import { sheetsActions } from "./sheets.js";
import { tasksActions } from "./tasks.js";
import { wikiActions } from "./wiki.js";

type FeishuUser = {
  name?: string;
  en_name?: string;
  avatar_url?: string;
  open_id: string;
  union_id?: string;
  email?: string;
  tenant_key?: string;
};

const REQUIRED_SCOPES = ["offline_access", "auth:user.id:read"];

const actions: Record<string, ConnectorActionDefinition> = {
  get_me: defineAction({
    description: "The connected Feishu user. `email` is present when the user has one and the app may read it.",
    effect: "read",
    scopes: [],
    input: z.object({}),
    async run(context) {
      const user = await feishuData(context, "/authen/v1/user_info") as FeishuUser;
      return {
        openId: user.open_id,
        unionId: user.union_id ?? null,
        name: user.name ?? null,
        enName: user.en_name ?? null,
        email: user.email ?? null,
        avatarUrl: user.avatar_url ?? null,
        tenantKey: user.tenant_key ?? null,
      };
    },
  }),
  ...docsActions,
  ...baseActions,
  ...sheetsActions,
  ...driveActions,
  ...wikiActions,
  ...calendarActions,
  ...tasksActions,
  ...minutesActions,
};

export const feishuConnector: ConnectorDefinition = {
  id: "feishu",
  name: "Feishu",
  fields: FEISHU_APP_FIELDS,
  auth: {
    type: "oauth",
    endpoints: (settings) => {
      const hosts = feishuHosts(settings);
      return { authorizeUrl: `${hosts.accounts}/authen/v1/authorize`, tokenUrl: `${hosts.open}/authen/v2/oauth/token` };
    },
    client: (fields) => ({ clientId: fields.appId as string, clientSecret: fields.appSecret as string }),
    tokenRequest: "json",
    pkce: true,
  },
  scopes: {
    required: REQUIRED_SCOPES,
    default: [...REQUIRED_SCOPES, "docx:document:readonly", "wiki:node:read", "bitable:app:readonly", "search:docs:read"],
    supported: [...new Set([...REQUIRED_SCOPES, ...Object.values(actions).flatMap((action) => action.scopes)])],
  },
  exclusive: false,
  app: (settings) => settings.appId || null,
  async identify(context) {
    const user = await feishuData(context, "/authen/v1/user_info") as FeishuUser;
    return { accountId: user.open_id, label: user.name || user.en_name || user.open_id, avatarUrl: user.avatar_url || null };
  },
  actions,
};
