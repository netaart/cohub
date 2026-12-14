import * as z from "zod";
import { defineAction } from "../connector.js";
import { api, fileId, invalid, resource, scope } from "./api.js";

const read = [scope("spreadsheets.readonly")];
const write = [scope("spreadsheets")];
const spreadsheet = resource;
const range = z.string().min(1).refine((s) => s !== "." && s !== "..").describe("A1 notation, e.g. 'Sales Q1'!A1:E50. Name the tab explicitly; URL gid is ignored.");
const values = z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).min(1)).min(1);
const valueInputOption = z.enum(["RAW", "USER_ENTERED"]).default("RAW").describe("RAW keeps text literal; USER_ENTERED evaluates formulas");
const input = z.object({ spreadsheet, range, values, valueInputOption });
const base = (ref: string) => `sheets/v4/spreadsheets/${fileId(ref)}`;
function checkTab(ref: string, a1: string) {
  if (!a1.includes("!") && /[?#&]gid=/.test(ref)) throw invalid("Include the tab name in the range (e.g. Sheet1!A1:B5). Use get_spreadsheet to look up a gid.");
}
const cells = (ref: string, a1: string) => {
  checkTab(ref, a1);
  return `${base(ref)}/values/${encodeURIComponent(a1)}`;
};

export const sheetsActions = {
  get_spreadsheet: defineAction({
    description: "Get a spreadsheet's title, URL and tabs without loading cells.", effect: "read", scopes: read, input: z.object({ spreadsheet }),
    run: (ctx, input) => api(ctx, base(input.spreadsheet), { query: { fields: "spreadsheetId,spreadsheetUrl,properties(title,timeZone,locale),sheets(properties)" } }),
  }),
  create_spreadsheet: defineAction({
    description: "Create a Google spreadsheet.", effect: "write", scopes: write, input: z.object({ title: z.string().min(1) }),
    run: (ctx, properties) => api(ctx, "sheets/v4/spreadsheets", { query: { fields: "spreadsheetId,spreadsheetUrl" }, body: { properties } }),
  }),
  read_range: defineAction({
    description: "Read a bounded range as rows of formatted values, raw values or formulas.", effect: "read", scopes: read,
    input: z.object({ spreadsheet, range, valueRenderOption: z.enum(["FORMATTED_VALUE", "UNFORMATTED_VALUE", "FORMULA"]).default("FORMATTED_VALUE") }),
    run: (ctx, input) => api(ctx, cells(input.spreadsheet, input.range), { query: { valueRenderOption: input.valueRenderOption } }),
  }),
  write_range: defineAction({
    description: "Overwrite cells in a range. Null skips a cell; an empty string clears it.", effect: "write", scopes: write, input,
    run: (ctx, item) => api(ctx, cells(item.spreadsheet, item.range), { method: "PUT", query: { valueInputOption: item.valueInputOption }, body: { values: item.values } }),
  }),
  append_rows: defineAction({
    description: "Insert rows after the table detected in a range.", effect: "write", scopes: write, input,
    run: (ctx, item) => api(ctx, `${cells(item.spreadsheet, item.range)}:append`, { query: { valueInputOption: item.valueInputOption, insertDataOption: "INSERT_ROWS" }, body: { values: item.values } }),
  }),
  batch_update_values: defineAction({
    description: "Update multiple ranges in one spreadsheet request.", effect: "write", scopes: write,
    input: z.object({ spreadsheet, valueInputOption, data: z.array(z.object({ range, values })).min(1).max(100) }),
    run(ctx, { spreadsheet, ...body }) {
      for (const item of body.data) checkTab(spreadsheet, item.range);
      return api(ctx, `${base(spreadsheet)}/values:batchUpdate`, { body });
    },
  }),
};
