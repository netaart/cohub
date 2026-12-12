import * as z from "zod";
import { defineAction, type ConnectorActionDefinition, type ConnectorContext } from "../connector.js";
import { feishuData, pageOf } from "./api.js";
import { batchOf, invalid, pageInput, resolveObject, tokenOf } from "./refs.js";

async function resolveTable(context: ConnectorContext, input: { base: string; table?: string }) {
  const { token, params } = await resolveObject(context, input.base, ["bitable"]);
  const linked = params.get("table");
  const table = input.table ?? linked;
  if (!table) throw invalid("table is required: pass a table id, or a base link that includes ?table=");
  return { app: encodeURIComponent(token), table: encodeURIComponent(table), view: !input.table || input.table === linked ? params.get("view") : null };
}

const baseRef = z.string().min(1).describe("A base link (/base/… or /wiki/…) or app token");
const tableRef = z.string().min(1).optional().describe("Table id; optional when the base link has ?table=");
const fieldValues = z.record(z.string(), z.unknown()).describe("Field name → value, in the shape the field type takes");

export const baseActions: Record<string, ConnectorActionDefinition> = {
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
    description: "Search records in a Base table. Optionally limited to a view or fields, filtered and sorted with Feishu's record-search syntax.",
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
    description: "Change fields of up to 1000 records in a Base table. Fields left out keep their values.",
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
};
