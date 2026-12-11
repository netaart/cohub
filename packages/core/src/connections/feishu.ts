import { CONNECTION_ERROR_CODES as CODES } from "@cohub/protocol";
import * as z from "zod";
import { defineAction, type ConnectorContext, type ConnectorDefinition } from "./connector.js";
import { ConnectionError } from "./errors.js";
import { FEISHU_APP_FIELDS, feishuData, feishuHosts, pageOf } from "./feishu-api.js";

type FeishuUser = {
  name?: string;
  en_name?: string;
  avatar_url?: string;
  open_id: string;
  union_id?: string;
  email?: string;
  tenant_key?: string;
};

type ObjectType = "docx" | "bitable";
type ResolvedObject = { token: string; table: string | null; view: string | null };

const invalid = (message: string) => new ConnectionError(400, CODES.inputInvalid, message);

const pageInput = (max: number) => ({
  pageSize: z.number().int().min(1).max(max).optional(),
  pageToken: z.string().min(1).optional(),
});

async function resolveObject(context: ConnectorContext, ref: string, type: ObjectType): Promise<ResolvedObject> {
  const value = ref.trim();
  let url: URL | null = null;
  try {
    url = /^https?:\/\//.test(value) ? new URL(value) : null;
  } catch {
    throw invalid(`"${value}" is not a valid link`);
  }
  if (!url) return { token: value, table: null, view: null };
  const [kind, token] = url.pathname.split("/").filter(Boolean);
  const table = url.searchParams.get("table");
  const view = url.searchParams.get("view");
  if (!token) throw invalid(`Could not find a document or base in ${value}`);
  if (kind === "wiki") {
    const data = await feishuData(context, "/wiki/v2/spaces/get_node", { query: { token, obj_type: "wiki" } });
    const node = data.node as { obj_token?: string; obj_type?: string } | undefined;
    if (!node?.obj_token) throw invalid(`The wiki page ${value} was not found`);
    if (node.obj_type !== type) throw invalid(`The wiki page ${value} is a ${node.obj_type}, not a ${type === "docx" ? "document" : "base"}`);
    return { token: node.obj_token, table, view };
  }
  if ((type === "docx" && kind !== "docx") || (type === "bitable" && kind !== "base")) {
    throw invalid(`${value} is not a ${type === "docx" ? "document (/docx/…)" : "base (/base/…)"} link`);
  }
  return { token, table, view };
}

async function resolveTable(context: ConnectorContext, input: { base: string; table?: string }) {
  const base = await resolveObject(context, input.base, "bitable");
  const table = input.table ?? base.table;
  if (!table) throw invalid("table is required: pass a table id, or a base link that includes ?table=");
  return { app: encodeURIComponent(base.token), table: encodeURIComponent(table), view: !input.table || input.table === base.table ? base.view : null };
}

const documentRef = z.string().min(1).describe("A document link (/docx/… or /wiki/…) or document id");
const baseRef = z.string().min(1).describe("A base link (/base/… or /wiki/…) or app token");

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
    required: ["offline_access", "auth:user.id:read"],
    default: ["offline_access", "auth:user.id:read", "docx:document:readonly", "wiki:node:read", "bitable:app:readonly"],
    supported: ["offline_access", "auth:user.id:read", "docx:document:readonly", "wiki:node:read", "bitable:app:readonly"],
  },
  exclusive: false,
  async identify(context) {
    const user = await feishuData(context, "/authen/v1/user_info") as FeishuUser;
    return { accountId: user.open_id, label: user.name || user.en_name || user.open_id, avatarUrl: user.avatar_url || null };
  },
  actions: {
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
    read_document: defineAction({
      description: "A document's title and plain-text content.",
      effect: "read",
      scopes: ["docx:document:readonly"],
      input: z.object({ document: documentRef }),
      async run(context, input) {
        const { token } = await resolveObject(context, input.document, "docx");
        const id = encodeURIComponent(token);
        const [meta, raw] = await Promise.all([
          feishuData(context, `/docx/v1/documents/${id}`),
          feishuData(context, `/docx/v1/documents/${id}/raw_content`, { query: { lang: 0 } }),
        ]);
        const document = meta.document as { title?: string; revision_id?: number } | undefined;
        return { documentId: token, title: document?.title ?? null, revisionId: document?.revision_id ?? null, content: raw.content ?? "" };
      },
    }),
    list_document_blocks: defineAction({
      description: "A document's blocks (headings, text, tables, images…) with their structure, a page at a time.",
      effect: "read",
      scopes: ["docx:document:readonly"],
      input: z.object({ document: documentRef, ...pageInput(500) }),
      async run(context, input) {
        const { token } = await resolveObject(context, input.document, "docx");
        return pageOf(await feishuData(context, `/docx/v1/documents/${encodeURIComponent(token)}/blocks`, {
          query: { page_size: input.pageSize, page_token: input.pageToken },
        }));
      },
    }),
    list_base_tables: defineAction({
      description: "The tables in a Base (多维表格).",
      effect: "read",
      scopes: ["bitable:app:readonly"],
      input: z.object({ base: baseRef, ...pageInput(100) }),
      async run(context, input) {
        const { token } = await resolveObject(context, input.base, "bitable");
        return pageOf(await feishuData(context, `/bitable/v1/apps/${encodeURIComponent(token)}/tables`, {
          query: { page_size: input.pageSize, page_token: input.pageToken },
        }));
      },
    }),
    list_base_fields: defineAction({
      description: "A Base table's fields (columns) and their types.",
      effect: "read",
      scopes: ["bitable:app:readonly"],
      input: z.object({ base: baseRef, table: z.string().min(1).optional().describe("Table id; optional when the base link has ?table="), ...pageInput(100) }),
      async run(context, input) {
        const { app, table } = await resolveTable(context, input);
        return pageOf(await feishuData(context, `/bitable/v1/apps/${app}/tables/${table}/fields`, {
          query: { page_size: input.pageSize, page_token: input.pageToken },
        }));
      },
    }),
    search_base_records: defineAction({
      description: "Records in a Base table, optionally limited to a view or fields, filtered and sorted with Feishu's record-search syntax.",
      effect: "read",
      scopes: ["bitable:app:readonly"],
      input: z.object({
        base: baseRef,
        table: z.string().min(1).optional().describe("Table id; optional when the base link has ?table="),
        viewId: z.string().min(1).optional().describe("View id; defaults to the view in the base link"),
        fieldNames: z.array(z.string().min(1)).max(200).optional(),
        filter: z.record(z.string(), z.unknown()).optional().describe("Feishu filter: { conjunction, conditions: [{ field_name, operator, value }] }"),
        sort: z.array(z.object({ field_name: z.string(), desc: z.boolean().optional() })).optional(),
        ...pageInput(500),
      }),
      async run(context, input) {
        const { app, table, view } = await resolveTable(context, input);
        return pageOf(await feishuData(context, `/bitable/v1/apps/${app}/tables/${table}/records/search`, {
          method: "POST",
          query: { page_size: input.pageSize, page_token: input.pageToken },
          body: { view_id: input.viewId ?? view ?? undefined, field_names: input.fieldNames, filter: input.filter, sort: input.sort },
        }));
      },
    }),
  },
};
