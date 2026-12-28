import * as z from "zod";
import { capabilityOf, defineAction, scopesOf, type ConnectorActionDefinition, type ConnectorDefinition } from "../connector.js";
import { appScopes, FEISHU_APP_FIELDS, feishuData, feishuHosts } from "./api.js";
import { approvalDefinitions, approvalInstances, approvalTasks } from "./approval.js";
import { baseActions } from "./base.js";
import { calendarActions } from "./calendar.js";
import { docsActions } from "./docs.js";
import { messagesActions } from "./im.js";
import { driveActions } from "./drive.js";
import { mailboxes, mailEvent, mailEvents, mailRead } from "./mail.js";
import { drafts, replyDraft, sending } from "./mail-compose.js";
import { manage, sharing } from "./mail-manage.js";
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

const mail = { ...mailRead, ...drafts, ...manage, create_reply_draft: replyDraft(false), create_reply_draft_with_attachment: replyDraft(true) };
export const mailChannelActions = new Set([...Object.keys(mail), ...Object.keys(sending)]);

const CAPABILITY_ACTIONS: Record<string, Record<string, ConnectorActionDefinition>> = {
  mail,
  mail_send: sending,
  mail_events: mailEvents,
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

export const actionBelongsToMailCapability = (action: string, id: string) =>
  action === "share_email_to_chat" ? id === "mail" : Object.hasOwn(CAPABILITY_ACTIONS[id] ?? {}, action);

const capabilities = Object.entries(CAPABILITY_ACTIONS).map(([id, actions]) =>
  id === "mail_events" ? { id, read: null, write: mailEvent.scopes } : capabilityOf(id, actions),
);

const actions: Record<string, ConnectorActionDefinition> = {
  share_email_to_chat: sharing,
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
  events: { "mail.received": mailEvent },
  async chats(context) {
    return (await mailboxes(context)).map(({ address, name }) => ({ id: address, name: name ? `${name} · ${address}` : address, direct: false }));
  },
  fields: FEISHU_APP_FIELDS,
  auth: {
    type: "oauth",
    grantScopes: (granted, allowed) => (granted.length ? granted : allowed).filter((scope) =>
      !scope.startsWith("mail:") || (granted.length > 0 && allowed.includes(scope)),
    ),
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
