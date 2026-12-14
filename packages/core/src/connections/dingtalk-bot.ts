import { CONNECTION_ERROR_CODES as CODES, type ConnectionEventType } from "@cohub/protocol";
import * as z from "zod";
import {
  CredentialsRejectedError,
  defineAction,
  downloadOf,
  fetchJson,
  requireUpload,
  ServiceResponseError,
  uploadBlob,
  type ConnectorContext,
  type ConnectorDefinition,
  type ConnectorEventDefinition,
} from "./connector.js";
import { ConnectionError } from "./errors.js";

const API = "https://api.dingtalk.com";
const OAPI = "https://oapi.dingtalk.com";
const TITLE_MAX = 20;

type DingTalkError = { code?: string; message?: string; errcode?: number; errmsg?: string };

async function dingtalk<T>(context: ConnectorContext, path: string, body: unknown): Promise<T> {
  const { response, body: reply } = await fetchJson(context, `${API}${path}`, {
    method: "POST",
    body,
    headers: { "x-acs-dingtalk-access-token": context.accessToken },
  });
  if (response.ok) return reply as T;
  const error = (reply ?? {}) as DingTalkError;
  const message = error.message || error.code || `HTTP ${response.status}`;
  if (response.status === 400) throw new ConnectionError(400, CODES.inputInvalid, `DingTalk: ${message}`);
  throw new ServiceResponseError(response.status === 403 && /token/i.test(message) ? 401 : response.status, message, reply);
}

const robotCode = (context: ConnectorContext) => context.settings.clientId as string;

const markdownTitle = (text: string) => {
  const line = text.split("\n").map((part) => part.replace(/[#>*_`[\]()!-]/g, "").trim()).find(Boolean) ?? "Cohub";
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
};

const target = z.object({
  conversationId: z.string().trim().min(1).max(128).optional().describe("A group's openConversationId (cid…), as the message event's chatId gives it after group:"),
  userIds: z.array(z.string().trim().min(1).max(64)).min(1).max(20).optional().describe("Members' userIds (staffId) for direct messages"),
});
type Target = z.output<typeof target>;

function where(input: Target) {
  if (Boolean(input.conversationId) === Boolean(input.userIds)) throw new ConnectionError(400, CODES.inputInvalid, "Give conversationId for a group or userIds for direct messages, not both");
  return input.conversationId ? { group: input.conversationId } : { users: input.userIds as string[] };
}

async function send(context: ConnectorContext, input: Target, msgKey: string, msgParam: Record<string, unknown>) {
  const to = where(input);
  const param = { robotCode: robotCode(context), msgKey, msgParam: JSON.stringify(msgParam) };
  if ("group" in to) {
    const sent = await dingtalk<{ processQueryKey: string }>(context, "/v1.0/robot/groupMessages/send", { ...param, openConversationId: to.group });
    return { messageKey: sent.processQueryKey };
  }
  const sent = await dingtalk<{ processQueryKey: string; invalidStaffIdList?: string[]; flowControlledStaffIdList?: string[] }>(context, "/v1.0/robot/oToMessages/batchSend", { ...param, userIds: to.users });
  return {
    messageKey: sent.processQueryKey,
    ...(sent.invalidStaffIdList?.length ? { invalidUserIds: sent.invalidStaffIdList } : {}),
    ...(sent.flowControlledStaffIdList?.length ? { throttledUserIds: sent.flowControlledStaffIdList } : {}),
  };
}

const EVENTS = {
  message: {
    description: "A message someone sent the bot: a direct message, or a group message that @mentions it (DingTalk sends bots no other group messages). The app needs the robot capability with its message receiving mode set to Stream. DingTalk callback /v1.0/im/bot/messages/get.",
    scopes: [],
  },
} satisfies Record<ConnectionEventType<"dingtalk_bot">, ConnectorEventDefinition>;

export const dingtalkBotConnector: ConnectorDefinition = {
  id: "dingtalk_bot",
  name: "DingTalk Bot",
  fields: [
    { key: "clientId", secret: false, pattern: /^ding[a-z0-9]{8,40}$/i, placeholder: "dingxxxxxxxxxxxxxxxx" },
    { key: "clientSecret", secret: true, pattern: /^[\w-]{16,128}$/ },
  ],
  auth: {
    type: "credentials",
    async issue({ fields, fetch, signal }) {
      const { response, body } = await fetchJson({ fetch, signal }, `${API}/v1.0/oauth2/accessToken`, {
        method: "POST",
        body: { appKey: fields.clientId, appSecret: fields.clientSecret },
      });
      const data = (body ?? {}) as { accessToken?: string; expireIn?: number } & DingTalkError;
      if (response.status >= 500 || response.status === 429) throw new ServiceResponseError(response.status, data.message || `HTTP ${response.status}`, body);
      if (!response.ok || !data.accessToken) throw new CredentialsRejectedError(data.message || "DingTalk does not recognize this Client ID and Client Secret");
      return { accessToken: data.accessToken, expiresAt: Date.now() + (data.expireIn && data.expireIn > 0 ? data.expireIn : 7200) * 1000 };
    },
  },
  scopes: { required: [], default: [], supported: [] },
  exclusive: false,
  async identify(context) {
    const clientId = context.settings.clientId as string;
    return { accountId: clientId, label: clientId, avatarUrl: null };
  },
  events: EVENTS,
  actions: {
    send_message: defineAction({
      description: "Send a Markdown message as the bot to a group it is in, or directly to up to 20 members. DingTalk renders headings, bold, links, images, lists and quotes; title is what notifications show (the first line by default).",
      effect: "write",
      scopes: [],
      input: target.extend({
        text: z.string().min(1).max(5000),
        title: z.string().trim().min(1).max(64).optional(),
      }),
      async run(context, input) {
        return send(context, input, "sampleMarkdown", { title: input.title ?? markdownTitle(input.text), text: input.text });
      },
    }),
    send_file: defineAction({
      description: "Send a file as the bot to a group or to members, up to 20 MB.",
      effect: "write",
      scopes: [],
      file: "upload",
      input: target,
      async run(context, input, file) {
        where(input);
        const upload = requireUpload(file);
        if (upload.bytes.byteLength > 20 * 1024 * 1024) throw new ConnectionError(413, CODES.inputInvalid, "DingTalk takes files up to 20 MB");
        const form = new FormData();
        form.set("media", uploadBlob(upload), upload.name);
        const { response, body } = await fetchJson(context, `${OAPI}/media/upload?access_token=${encodeURIComponent(context.accessToken)}&type=file`, { method: "POST", body: form });
        const media = (body ?? {}) as { media_id?: string } & DingTalkError;
        if (!response.ok || !media.media_id) throw new ConnectionError(400, CODES.inputInvalid, `DingTalk did not take the file: ${media.errmsg || `HTTP ${response.status}`}`);
        const type = upload.name.includes(".") ? upload.name.split(".").at(-1)?.toLowerCase() : "file";
        return send(context, input, "sampleFile", { mediaId: media.media_id, fileName: upload.name, fileType: type });
      },
    }),
    recall_message: defineAction({
      description: "Recall messages the bot sent, by the messageKey send_message or send_file returned. Group messages need the group's conversationId.",
      effect: "write",
      scopes: [],
      input: z.object({
        messageKeys: z.array(z.string().trim().min(1).max(256)).min(1).max(20),
        conversationId: z.string().trim().min(1).max(128).optional().describe("The group the messages were sent to; leave it out for direct messages"),
      }),
      async run(context, input) {
        const common = { robotCode: robotCode(context), processQueryKeys: input.messageKeys };
        const result = input.conversationId
          ? await dingtalk<{ successResult?: string[]; failedResult?: Record<string, string> }>(context, "/v1.0/robot/groupMessages/recall", { ...common, openConversationId: input.conversationId })
          : await dingtalk<{ successResult?: string[]; failedResult?: Record<string, string> }>(context, "/v1.0/robot/otoMessages/batchRecall", common);
        return { recalled: result.successResult ?? [], failed: result.failedResult ?? {} };
      },
    }),
    download_file: defineAction({
      description: "Download a picture, file, voice or video someone sent the bot, by the downloadCode in the message.",
      effect: "read",
      scopes: [],
      file: "download",
      input: z.object({
        downloadCode: z.string().trim().min(1).max(2048),
        name: z.string().trim().min(1).max(255).optional().describe("The file name to save it as"),
      }),
      async run(context, input) {
        const { downloadUrl } = await dingtalk<{ downloadUrl?: string }>(context, "/v1.0/robot/messageFiles/download", { downloadCode: input.downloadCode, robotCode: robotCode(context) });
        if (!downloadUrl || !/^https:\/\/([\w-]+\.)+(dingtalk\.com|aliyuncs\.com|alicdn\.com|dingtalkapps\.com)\//i.test(downloadUrl)) throw new ConnectionError(502, CODES.providerError, "DingTalk gave no download link for this file");
        const response = await context.fetch(downloadUrl, { redirect: "error", signal: context.signal });
        if (!response.ok) throw new ServiceResponseError(response.status, `DingTalk's storage answered ${response.status}`, null);
        return downloadOf(response, input.name ?? "dingtalk-file");
      },
    }),
  },
};
