import { CONNECTION_ERROR_CODES as CODES } from "@cohub/protocol";
import * as z from "zod";
import { defineAction, ServiceResponseError, type ConnectorContext, type ConnectorDefinition } from "./connector.js";
import { ConnectionError } from "./errors.js";
import { FEISHU_APP_FIELDS, feishuData, feishuHosts, pageOf } from "./feishu-api.js";
import { appendBlocks, markdownBatches } from "./feishu-docs.js";

type FeishuUser = {
  name?: string;
  en_name?: string;
  avatar_url?: string;
  open_id: string;
  union_id?: string;
  email?: string;
  tenant_key?: string;
};

type ObjectType = "docx" | "bitable" | "sheet";
type ResolvedObject = { token: string; type: ObjectType | null; params: URLSearchParams };
type WikiNode = { space_id: string; node_token: string; obj_token: string; obj_type: string };
type Sheet = { sheet_id: string; title: string; resource_type?: string; grid_properties?: { row_count?: number; column_count?: number } };

const OBJECTS: Record<ObjectType, { path: string; noun: string }> = {
  docx: { path: "docx", noun: "document" },
  bitable: { path: "base", noun: "base" },
  sheet: { path: "sheets", noun: "spreadsheet" },
};

const MAX_SHEET_CELLS = 10_000;
const MAX_CALENDAR_DAYS = 40;
const SUBSCRIBABLE = ["docx", "sheet", "bitable"] as const;

const invalid = (message: string) => new ConnectionError(400, CODES.inputInvalid, message);

const pageInput = (max: number) => ({
  pageSize: z.number().int().min(1).max(max).optional(),
  pageToken: z.string().min(1).optional(),
});

function linkOf(value: string): URL | null {
  if (!/^https?:\/\//.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    throw invalid(`"${value}" is not a valid link`);
  }
}

async function wikiNode(context: ConnectorContext, token: string): Promise<WikiNode> {
  const data = await feishuData(context, "/wiki/v2/spaces/get_node", { query: { token, obj_type: "wiki" } });
  const node = data.node as WikiNode | undefined;
  if (!node?.obj_token) throw invalid(`The wiki page ${token} was not found`);
  return node;
}

async function resolveObject(context: ConnectorContext, ref: string, types: readonly ObjectType[]): Promise<ResolvedObject> {
  const value = ref.trim();
  const url = linkOf(value);
  if (!url) return { token: value, type: null, params: new URLSearchParams() };
  const [kind, token] = url.pathname.split("/").filter(Boolean);
  const nouns = types.map((type) => OBJECTS[type].noun).join(" or ");
  if (!token) throw invalid(`Could not find a ${nouns} in ${value}`);
  if (kind === "wiki") {
    const node = await wikiNode(context, token);
    const type = types.find((candidate) => candidate === node.obj_type);
    if (!type) throw invalid(`The wiki page ${value} is a ${node.obj_type}, not a ${nouns}`);
    return { token: node.obj_token, type, params: url.searchParams };
  }
  const type = types.find((candidate) => OBJECTS[candidate].path === kind);
  if (!type) throw invalid(`${value} is not a ${nouns} link (${types.map((candidate) => `/${OBJECTS[candidate].path}/…`).join(", ")} or /wiki/…)`);
  return { token, type, params: url.searchParams };
}

const tokenOf = async (context: ConnectorContext, ref: string, type: ObjectType) => (await resolveObject(context, ref, [type])).token;

async function resolveTable(context: ConnectorContext, input: { base: string; table?: string }) {
  const { token, params } = await resolveObject(context, input.base, ["bitable"]);
  const linked = params.get("table");
  const table = input.table ?? linked;
  if (!table) throw invalid("table is required: pass a table id, or a base link that includes ?table=");
  return { app: encodeURIComponent(token), table: encodeURIComponent(table), view: !input.table || input.table === linked ? params.get("view") : null };
}

function folderToken(ref: string): string {
  const value = ref.trim();
  const url = linkOf(value);
  if (!url) return value;
  const [kind, sub, token] = url.pathname.split("/").filter(Boolean);
  if (kind !== "drive" || sub !== "folder" || !token) throw invalid(`${value} is not a folder link (/drive/folder/…)`);
  return token;
}

async function wikiParent(context: ConnectorContext, ref: string): Promise<{ spaceId: string; nodeToken: string | null }> {
  const value = ref.trim();
  const url = linkOf(value);
  const [kind, first, second] = url ? url.pathname.split("/").filter(Boolean) : [];
  if (url && kind !== "wiki") throw invalid(`${value} is not a wiki link (/wiki/…)`);
  if (url && first === "space") {
    if (!second) throw invalid(`Could not find a wiki space in ${value}`);
    return { spaceId: second, nodeToken: null };
  }
  const token = url ? first : value;
  if (!token) throw invalid(`Could not find a wiki page in ${value}`);
  if (!url && /^\d+$/.test(token)) return { spaceId: token, nodeToken: null };
  const node = await wikiNode(context, token);
  return { spaceId: node.space_id, nodeToken: node.node_token };
}

const columnNumber = (letters: string) => [...letters.toUpperCase()].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);
const columnLetters = (number: number): string => number <= 0 ? "" : columnLetters(Math.floor((number - 1) / 26)) + String.fromCharCode(65 + ((number - 1) % 26));

function boundedCells(cells: string, sheet: Sheet): { cells: string; cut: boolean } {
  const match = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i.exec(cells);
  if (!match) throw invalid(`"${cells}" is not an A1 range such as A1:D50 or A:D`);
  const [, startColumn = "A", startRow, endColumn, endRow] = match;
  const first = columnNumber(startColumn);
  const last = columnNumber(endColumn ?? startColumn);
  const top = Number(startRow) || 1;
  const bottom = Number(endRow) || (endColumn || !startRow ? sheet.grid_properties?.row_count ?? top : top);
  if (last < first || bottom < top) throw invalid(`"${cells}" ends before it starts`);
  const rows = Math.max(1, Math.floor(MAX_SHEET_CELLS / (last - first + 1)));
  const end = Math.min(bottom, top + rows - 1);
  return { cells: `${columnLetters(first)}${top}:${columnLetters(last)}${end}`, cut: end < bottom };
}

function splitRange(range: string, sheets: Sheet[]): { sheet: string | null; cells: string | null } {
  const bang = range.lastIndexOf("!");
  if (bang >= 0) return { sheet: range.slice(0, bang), cells: range.slice(bang + 1) || null };
  const named = sheets.some((sheet) => sheet.sheet_id === range || sheet.title === range);
  return !named && /^[A-Z]+\d*(:[A-Z]+\d*)?$/i.test(range) ? { sheet: null, cells: range } : { sheet: range, cells: null };
}

const time = z.iso.datetime({ offset: true }).describe("ISO 8601 with an offset, e.g. 2026-12-12T09:00:00+08:00");

function timeWindow(input: { start: string; end: string }, maxDays?: number) {
  const start = Date.parse(input.start);
  const end = Date.parse(input.end);
  if (end <= start) throw invalid("end must be after start");
  if (maxDays && end - start >= maxDays * 86_400_000) throw invalid(`The window must be shorter than ${maxDays} days: split it into several calls`);
  return { start, end };
}

async function calendarOf(context: ConnectorContext, calendar: string | undefined): Promise<string> {
  if (calendar) return calendar;
  const data = await feishuData(context, "/calendar/v4/calendars/primary", { method: "POST", body: {} });
  const id = (data.calendars as { calendar?: { calendar_id?: string } }[] | undefined)?.[0]?.calendar?.calendar_id;
  if (!id) throw new ServiceResponseError(502, "Feishu returned no primary calendar", data);
  return id;
}

async function subscribedFile(context: ConnectorContext, input: { file: string; fileType?: (typeof SUBSCRIBABLE)[number] }) {
  const { token, type } = await resolveObject(context, input.file, SUBSCRIBABLE);
  const fileType = type ?? input.fileType;
  if (!fileType) throw invalid(`fileType is required with a bare token: one of ${SUBSCRIBABLE.join(", ")}`);
  return { path: `/drive/v1/files/${encodeURIComponent(token)}`, fileToken: token, fileType };
}

const documentRef = z.string().min(1).describe("A document link (/docx/… or /wiki/…) or document id");
const baseRef = z.string().min(1).describe("A base link (/base/… or /wiki/…) or app token");
const tableRef = z.string().min(1).optional().describe("Table id; optional when the base link has ?table=");
const markdown = z.string().min(1).describe("Markdown: headings, lists, quotes, code, todos, tables");
const calendarRef = z.string().min(1).optional().describe("Calendar id; defaults to the user's primary calendar");
const fieldValues = z.record(z.string(), z.unknown()).describe("Field name → value, in the shape the field type takes");
const fileRef = {
  file: z.string().min(1).describe("A document, spreadsheet or base link (/docx/…, /sheets/…, /base/… or /wiki/…), or a file token with fileType"),
  fileType: z.enum(SUBSCRIBABLE).optional().describe("Needed only with a bare token"),
};

const batchOf = <T extends z.ZodType>(item: T, max: number, noun: string) =>
  z.array(item).min(1).max(max, `At most ${max} ${noun} per call: split them into several calls`);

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
    default: ["offline_access", "auth:user.id:read", "docx:document:readonly", "wiki:node:read", "bitable:app:readonly", "search:docs:read"],
    supported: [
      "offline_access",
      "auth:user.id:read",
      "docx:document:readonly",
      "wiki:node:read",
      "bitable:app:readonly",
      "search:docs:read",
      "docx:document:create",
      "docx:document.block:convert",
      "docx:document:write_only",
      "base:record:create",
      "base:record:update",
      "base:record:delete",
      "sheets:spreadsheet:readonly",
      "space:document:retrieve",
      "wiki:node:retrieve",
      "calendar:calendar:read",
      "calendar:calendar.event:read",
      "calendar:calendar.free_busy:read",
      "docs:event:subscribe",
    ],
  },
  exclusive: false,
  app: (settings) => settings.appId || null,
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
    search_docs: defineAction({
      description: "Search the documents, sheets, bases and wiki pages the user can see, by keyword. Up to 20 results a page.",
      effect: "read",
      scopes: ["search:docs:read"],
      input: z.object({
        query: z.string().describe("Keywords; may be empty when types narrows the search"),
        types: z.array(z.enum(["docx", "doc", "sheet", "bitable", "mindnote", "slides", "file", "folder", "wiki"])).min(1).optional(),
        ...pageInput(20),
      }),
      async run(context, input) {
        const filter = input.types ? { doc_types: input.types.map((type) => type.toUpperCase()) } : {};
        const data = await feishuData(context, "/search/v2/doc_wiki/search", {
          method: "POST",
          body: { query: input.query, doc_filter: filter, wiki_filter: filter, page_size: input.pageSize, page_token: input.pageToken },
        });
        return { ...pageOf({ ...data, items: data.res_units }), total: typeof data.total === "number" ? data.total : null };
      },
    }),
    read_document: defineAction({
      description: "A document's title and plain-text content.",
      effect: "read",
      scopes: ["docx:document:readonly"],
      input: z.object({ document: documentRef }),
      async run(context, input) {
        const token = await tokenOf(context, input.document, "docx");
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
        const token = await tokenOf(context, input.document, "docx");
        return pageOf(await feishuData(context, `/docx/v1/documents/${encodeURIComponent(token)}/blocks`, {
          query: { page_size: input.pageSize, page_token: input.pageToken },
        }));
      },
    }),
    create_document: defineAction({
      description: "Create a document, in the user's root folder or a given folder, optionally filled from Markdown. Markdown images are not uploaded: each becomes a link to its URL.",
      effect: "write",
      scopes: ["docx:document:create", "docx:document.block:convert", "docx:document:write_only"],
      input: z.object({
        title: z.string().min(1).max(800),
        folder: z.string().min(1).optional().describe("A folder link (/drive/folder/…) or folder token"),
        markdown: markdown.optional(),
      }),
      async run(context, input) {
        const batches = input.markdown ? await markdownBatches(context, input.markdown) : [];
        const data = await feishuData(context, "/docx/v1/documents", {
          method: "POST",
          body: { title: input.title, folder_token: input.folder ? folderToken(input.folder) : undefined },
        });
        const document = data.document as { document_id: string; title?: string; revision_id?: number };
        const revision = await appendBlocks(context, document.document_id, batches);
        return { documentId: document.document_id, title: document.title ?? input.title, revisionId: revision ?? document.revision_id ?? null };
      },
    }),
    append_document: defineAction({
      description: "Append Markdown to the end of a document. Markdown images are not uploaded: each becomes a link to its URL. Large content goes in several writes, so a failure part-way leaves the earlier part in place.",
      effect: "write",
      scopes: ["docx:document.block:convert", "docx:document:write_only"],
      input: z.object({ document: documentRef, markdown }),
      async run(context, input) {
        const token = await tokenOf(context, input.document, "docx");
        const batches = await markdownBatches(context, input.markdown);
        return { documentId: token, revisionId: await appendBlocks(context, token, batches) };
      },
    }),
    list_base_tables: defineAction({
      description: "The tables in a Base (多维表格).",
      effect: "read",
      scopes: ["bitable:app:readonly"],
      input: z.object({ base: baseRef, ...pageInput(100) }),
      async run(context, input) {
        const token = await tokenOf(context, input.base, "bitable");
        return pageOf(await feishuData(context, `/bitable/v1/apps/${encodeURIComponent(token)}/tables`, {
          query: { page_size: input.pageSize, page_token: input.pageToken },
        }));
      },
    }),
    list_base_fields: defineAction({
      description: "A Base table's fields (columns) and their types.",
      effect: "read",
      scopes: ["bitable:app:readonly"],
      input: z.object({ base: baseRef, table: tableRef, ...pageInput(100) }),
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
        table: tableRef,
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
    create_records: defineAction({
      description: "Add up to 1000 records to a Base table. People fields take open_ids.",
      effect: "write",
      scopes: ["base:record:create"],
      input: z.object({ base: baseRef, table: tableRef, records: batchOf(fieldValues, 1000, "records") }),
      async run(context, input) {
        const { app, table } = await resolveTable(context, input);
        const data = await feishuData(context, `/bitable/v1/apps/${app}/tables/${table}/records/batch_create`, {
          method: "POST",
          body: { records: input.records.map((fields) => ({ fields })) },
        });
        return { records: data.records ?? [] };
      },
    }),
    update_records: defineAction({
      description: "Change fields of up to 1000 records in a Base table; fields left out keep their values.",
      effect: "write",
      scopes: ["base:record:update"],
      input: z.object({
        base: baseRef,
        table: tableRef,
        records: batchOf(z.object({ recordId: z.string().min(1), fields: fieldValues }), 1000, "records"),
      }),
      async run(context, input) {
        const { app, table } = await resolveTable(context, input);
        const data = await feishuData(context, `/bitable/v1/apps/${app}/tables/${table}/records/batch_update`, {
          method: "POST",
          body: { records: input.records.map((record) => ({ record_id: record.recordId, fields: record.fields })) },
        });
        return { records: data.records ?? [] };
      },
    }),
    delete_records: defineAction({
      description: "Delete up to 500 records from a Base table.",
      effect: "write",
      scopes: ["base:record:delete"],
      input: z.object({ base: baseRef, table: tableRef, recordIds: batchOf(z.string().min(1), 500, "records") }),
      async run(context, input) {
        const { app, table } = await resolveTable(context, input);
        const data = await feishuData(context, `/bitable/v1/apps/${app}/tables/${table}/records/batch_delete`, {
          method: "POST",
          body: { records: input.recordIds },
        });
        return { records: data.records ?? [] };
      },
    }),
    read_sheet: defineAction({
      description: `Cell values of a spreadsheet, with its sheets. Without a range, reads the first sheet (or the link's ?sheet=). At most ${MAX_SHEET_CELLS} cells: a larger range is cut short and \`truncated\` is true: read the rest with a range that starts after it.`,
      effect: "read",
      scopes: ["sheets:spreadsheet:readonly"],
      input: z.object({
        spreadsheet: z.string().min(1).describe("A spreadsheet link (/sheets/… or /wiki/…) or spreadsheet token"),
        range: z.string().min(1).optional().describe("`Sheet1!A1:D50`, `<sheetId>!A:D`, `Sheet1`, or `A1:D50` on the default sheet"),
      }),
      async run(context, input) {
        const { token, params } = await resolveObject(context, input.spreadsheet, ["sheet"]);
        const id = encodeURIComponent(token);
        const data = await feishuData(context, `/sheets/v3/spreadsheets/${id}/sheets/query`);
        const sheets = data.sheets as Sheet[] | undefined ?? [];
        const wanted = input.range ? splitRange(input.range.trim(), sheets) : { sheet: null, cells: null };
        const name = wanted.sheet ?? params.get("sheet");
        const sheet = name ? sheets.find((candidate) => candidate.sheet_id === name || candidate.title === name) : sheets[0];
        if (!sheet) throw invalid(name ? `No sheet "${name}" here. Sheets: ${sheets.map((candidate) => candidate.title).join(", ")}` : "The spreadsheet has no sheets");
        if (sheet.resource_type && sheet.resource_type !== "sheet") throw invalid(`"${sheet.title}" is an embedded ${sheet.resource_type}, not a grid of cells`);
        const { cells, cut } = boundedCells(wanted.cells ?? `A:${columnLetters(sheet.grid_properties?.column_count ?? 1)}`, sheet);
        const read = await feishuData(context, `/sheets/v2/spreadsheets/${id}/values/${encodeURIComponent(`${sheet.sheet_id}!${cells}`)}`, {
          query: { valueRenderOption: "ToString", dateTimeRenderOption: "FormattedString" },
        });
        const values = ((read.valueRange as { values?: unknown[][] } | undefined)?.values ?? []).slice();
        while (values.length && values.at(-1)?.every((cell) => cell === null || cell === "")) values.pop();
        return {
          sheets: sheets.map((candidate) => ({ sheetId: candidate.sheet_id, title: candidate.title })),
          sheetId: sheet.sheet_id,
          title: sheet.title,
          range: `${sheet.title}!${cells}`,
          values,
          truncated: cut,
        };
      },
    }),
    list_drive_files: defineAction({
      description: "Files, folders and documents in a Drive folder, or in the user's root folder (which lists everything at once, unpaged).",
      effect: "read",
      scopes: ["space:document:retrieve"],
      input: z.object({ folder: z.string().min(1).optional().describe("A folder link (/drive/folder/…) or folder token"), ...pageInput(200) }),
      async run(context, input) {
        const data = await feishuData(context, "/drive/v1/files", {
          query: { folder_token: input.folder ? folderToken(input.folder) : undefined, page_size: input.pageSize, page_token: input.pageToken },
        });
        return pageOf({ items: data.files, has_more: data.has_more, page_token: data.next_page_token });
      },
    }),
    list_wiki_nodes: defineAction({
      description: "The child pages of a wiki page, or the top-level pages of a wiki space. Up to 50 a page.",
      effect: "read",
      scopes: ["wiki:node:retrieve", "wiki:node:read"],
      input: z.object({ wiki: z.string().min(1).describe("A wiki page link (/wiki/…), a space link (/wiki/space/…), a node token or a space id"), ...pageInput(50) }),
      async run(context, input) {
        const { spaceId, nodeToken } = await wikiParent(context, input.wiki);
        const data = await feishuData(context, `/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`, {
          query: { parent_node_token: nodeToken ?? undefined, page_size: input.pageSize, page_token: input.pageToken },
        });
        return { spaceId, parentNodeToken: nodeToken, ...pageOf(data) };
      },
    }),
    list_calendar_events: defineAction({
      description: `Events in a calendar between two times, recurring events expanded into their occurrences. The window must be shorter than ${MAX_CALENDAR_DAYS} days and returns at most 1000 events, unpaged.`,
      effect: "read",
      scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
      input: z.object({ calendar: calendarRef, start: time, end: time }),
      async run(context, input) {
        const { start, end } = timeWindow(input, MAX_CALENDAR_DAYS);
        const calendarId = await calendarOf(context, input.calendar);
        const data = await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/instance_view`, {
          query: { start_time: Math.floor(start / 1000), end_time: Math.floor(end / 1000), user_id_type: "open_id" },
        });
        return { calendarId, items: Array.isArray(data.items) ? data.items : [] };
      },
    }),
    get_freebusy: defineAction({
      description: "Busy slots on the primary calendars of the user, or of up to 10 given users, between two times.",
      effect: "read",
      scopes: ["calendar:calendar.free_busy:read"],
      input: z.object({
        users: z.array(z.string().min(1)).min(1).max(10).optional().describe("open_ids; defaults to the connected user"),
        start: time,
        end: time,
      }),
      async run(context, input) {
        const { start, end } = timeWindow(input);
        const users = input.users ?? [(await feishuData(context, "/authen/v1/user_info") as FeishuUser).open_id];
        return {
          users: await Promise.all(users.map(async (userId) => {
            const data = await feishuData(context, "/calendar/v4/freebusy/list", {
              method: "POST",
              query: { user_id_type: "open_id" },
              body: { time_min: new Date(start).toISOString(), time_max: new Date(end).toISOString(), user_id: userId },
            });
            return { userId, busy: Array.isArray(data.freebusy_list) ? data.freebusy_list : [] };
          })),
        };
      },
    }),
    subscribe_document_events: defineAction({
      description: "Hear a document, spreadsheet or base change: its events arrive on this app's Feishu Bot connection as `document.edited` or `base.records_changed`, in Space hooks on `connection.event`. The user must own or manage the file.",
      effect: "write",
      scopes: ["docs:event:subscribe"],
      heardBy: "feishu_bot",
      input: z.object(fileRef),
      async run(context, input) {
        const { path, fileToken, fileType } = await subscribedFile(context, input);
        await feishuData(context, `${path}/subscribe`, { method: "POST", query: { file_type: fileType } });
        return { fileToken, fileType, subscribed: true };
      },
    }),
    unsubscribe_document_events: defineAction({
      description: "Stop hearing a document, spreadsheet or base that subscribe_document_events subscribed to.",
      effect: "write",
      scopes: ["docs:event:subscribe"],
      input: z.object(fileRef),
      async run(context, input) {
        const { path, fileToken, fileType } = await subscribedFile(context, input);
        await feishuData(context, `${path}/delete_subscribe`, { method: "DELETE", query: { file_type: fileType } });
        return { fileToken, fileType, subscribed: false };
      },
    }),
    subscribe_calendar_events: defineAction({
      description: "Hear a calendar's event changes: they arrive on this app's Feishu Bot connection as `calendar.changed`, in Space hooks on `connection.event`. The user needs at least reader access to the calendar.",
      effect: "write",
      scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
      heardBy: "feishu_bot",
      input: z.object({ calendar: calendarRef }),
      async run(context, input) {
        const calendarId = await calendarOf(context, input.calendar);
        await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/subscription`, { method: "POST", body: {} });
        return { calendarId, subscribed: true };
      },
    }),
    unsubscribe_calendar_events: defineAction({
      description: "Stop hearing a calendar that subscribe_calendar_events subscribed to.",
      effect: "write",
      scopes: ["calendar:calendar:read", "calendar:calendar.event:read"],
      input: z.object({ calendar: calendarRef }),
      async run(context, input) {
        const calendarId = await calendarOf(context, input.calendar);
        await feishuData(context, `/calendar/v4/calendars/${encodeURIComponent(calendarId)}/events/unsubscription`, { method: "POST", body: {} });
        return { calendarId, subscribed: false };
      },
    }),
  },
};
