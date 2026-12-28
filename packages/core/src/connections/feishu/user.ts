import * as z from "zod";
import { capabilityOf, defineAction, scopesOf, type ConnectorActionDefinition, type ConnectorDefinition } from "../connector.js";
import { appScopes, FEISHU_APP_FIELDS, feishuData, feishuHosts } from "./api.js";
import { approvalDefinitions, approvalInstances, approvalTasks } from "./approval.js";
import { baseActions } from "./base.js";
import { calendarActions } from "./calendar.js";
import { docsActions } from "./docs.js";
import { messagesActions } from "./im.js";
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

const REQUIRED_SCOPES = ["offline_access"];

const CAPABILITY_ACTIONS: Record<string, Record<string, ConnectorActionDefinition>> = {
  messages: messagesActions,
  docs: docsActions,
  wiki: wikiActions,
  base: baseActions,
  sheets: sheetsActions,
  drive: driveActions,
  calendar: calendarActions,
  tasks: tasksActions,
  minutes: minutesActions,
  approval_definitions: approvalDefinitions,
  approval_instances: approvalInstances,
  approval_tasks: approvalTasks,
};

const capabilities = Object.entries(CAPABILITY_ACTIONS).map(([id, actions]) => capabilityOf(id, actions));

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
  ...Object.assign({}, ...Object.values(CAPABILITY_ACTIONS)),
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
  scopes: scopesOf(REQUIRED_SCOPES, capabilities, { messages: "read", docs: "read", wiki: "read", base: "read" }),
  capabilities,
  enabledScopes: (context) => appScopes(context, "user"),
  exclusive: false,
  app: (settings) => settings.appId || null,
  async identify(context) {
    const user = await feishuData(context, "/authen/v1/user_info") as FeishuUser;
    return { accountId: user.open_id, label: user.name || user.en_name || user.open_id, avatarUrl: user.avatar_url || null };
  },
  actions,
};
