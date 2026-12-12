import * as z from "zod";
import { defineAction, type ConnectorActionDefinition, type ConnectorContext } from "../connector.js";
import { feishuData } from "./api.js";
import { batchOf, invalid, resolveObject } from "./refs.js";

type Sheet = { sheet_id: string; title: string; resource_type?: string; grid_properties?: { row_count?: number; column_count?: number } };
type Cell = string | number | boolean | null;

const MAX_SHEET_CELLS = 10_000;
const MAX_WRITE_ROWS = 5000;
const MAX_WRITE_COLUMNS = 100;

const columnNumber = (letters: string) => [...letters.toUpperCase()].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0);
const columnLetters = (number: number): string => number <= 0 ? "" : columnLetters(Math.floor((number - 1) / 26)) + String.fromCharCode(65 + ((number - 1) % 26));

function boundedCells(cells: string, sheet: Sheet): { cells: string; cut: boolean } {
  const match = /^([A-Z]+)([1-9]\d*)?(?::([A-Z]+)([1-9]\d*)?)?$/i.exec(cells);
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
  const cells = /^[A-Z]{1,3}\d*(:[A-Z]{1,3}\d*)?$/i.test(range);
  if (named && cells) throw invalid(`"${range}" is both a sheet and a cell range: write "${range}!A1" for the sheet, or "<sheet>!${range}" for the cells`);
  return cells ? { sheet: null, cells: range } : { sheet: range, cells: null };
}

async function sheetOf(context: ConnectorContext, spreadsheet: string, range: string | undefined) {
  const { token, params } = await resolveObject(context, spreadsheet, ["sheet"]);
  const id = encodeURIComponent(token);
  const data = await feishuData(context, `/sheets/v3/spreadsheets/${id}/sheets/query`);
  const sheets = data.sheets as Sheet[] | undefined ?? [];
  const wanted = range ? splitRange(range.trim(), sheets) : { sheet: null, cells: null };
  const name = wanted.sheet ?? params.get("sheet");
  const sheet = name ? sheets.find((candidate) => candidate.sheet_id === name) ?? sheets.find((candidate) => candidate.title === name) : sheets[0];
  if (!sheet) throw invalid(name ? `No sheet "${name}" here. Sheets: ${sheets.map((candidate) => candidate.title).join(", ")}` : "The spreadsheet has no sheets");
  if (sheet.resource_type && sheet.resource_type !== "sheet") throw invalid(`"${sheet.title}" is an embedded ${sheet.resource_type}, not a grid of cells`);
  return { id, sheets, sheet, cells: wanted.cells };
}

function writtenCells(cells: string | null, values: Cell[][]): string {
  const match = /^([A-Z]+)([1-9]\d*)?(?::([A-Z]+)([1-9]\d*)?)?$/i.exec(cells ?? "A1");
  if (!match) throw invalid(`"${cells}" is not an A1 cell or range such as B2 or B2:D10`);
  const [, startColumn = "A", startRow, endColumn, endRow] = match;
  const first = columnNumber(startColumn);
  const top = Number(startRow) || 1;
  const last = first + Math.max(1, ...values.map((row) => row.length)) - 1;
  const bottom = top + values.length - 1;
  if ((endColumn && columnNumber(endColumn) < last) || (endRow && Number(endRow) < bottom)) {
    throw invalid(`${values.length} rows × ${last - first + 1} columns do not fit in "${cells}"`);
  }
  return `${columnLetters(first)}${top}:${columnLetters(last)}${bottom}`;
}

const titled = (range: string, sheet: Sheet) => `${sheet.title}!${range.slice(range.indexOf("!") + 1)}`;

const spreadsheetRef = z.string().min(1).describe("A spreadsheet link (/sheets/… or /wiki/…) or spreadsheet token");

const rows = batchOf(
  z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(MAX_WRITE_COLUMNS, `At most ${MAX_WRITE_COLUMNS} columns per call`),
  MAX_WRITE_ROWS,
  "rows",
).describe("Rows of cell values");

export const sheetsActions: Record<string, ConnectorActionDefinition> = {
  read_sheet: defineAction({
    description: `Cell values of a spreadsheet, with its sheets. Without a range, reads the first sheet (or the link's ?sheet=). At most ${MAX_SHEET_CELLS} cells: a larger range is cut short and \`truncated\` is true: read the rest with a range that starts after it.`,
    effect: "read",
    scopes: ["sheets:spreadsheet:readonly"],
    input: z.object({
      spreadsheet: spreadsheetRef,
      range: z.string().min(1).optional().describe("`Sheet1!A1:D50`, `<sheetId>!A:D`, `Sheet1`, or `A1:D50` on the default sheet"),
    }),
    async run(context, input) {
      const { id, sheets, sheet, cells: wanted } = await sheetOf(context, input.spreadsheet, input.range);
      const { cells, cut } = boundedCells(wanted ?? `A:${columnLetters(sheet.grid_properties?.column_count ?? 1)}`, sheet);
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
  write_sheet: defineAction({
    description: `Write rows of values into a sheet, overwriting what is there. At most ${MAX_WRITE_ROWS} rows × ${MAX_WRITE_COLUMNS} columns a call.`,
    effect: "write",
    scopes: ["sheets:spreadsheet"],
    input: z.object({
      spreadsheet: spreadsheetRef,
      range: z.string().min(1).describe("Where the first row starts: `Sheet1!B2`, `<sheetId>!B2`, or `B2` on the default sheet; a full range must fit the values"),
      values: rows,
    }),
    async run(context, input) {
      const { id, sheet, cells } = await sheetOf(context, input.spreadsheet, input.range);
      const range = `${sheet.sheet_id}!${writtenCells(cells, input.values)}`;
      const data = await feishuData(context, `/sheets/v2/spreadsheets/${id}/values`, { method: "PUT", body: { valueRange: { range, values: input.values } } });
      return { sheetId: sheet.sheet_id, range: titled(String(data.updatedRange ?? range), sheet), updatedCells: data.updatedCells ?? null };
    },
  }),
  append_rows: defineAction({
    description: `Append rows below a sheet's data, inserting new rows. They go in the first empty row under the start cell (A1 unless given). At most ${MAX_WRITE_ROWS} rows × ${MAX_WRITE_COLUMNS} columns a call.`,
    effect: "write",
    scopes: ["sheets:spreadsheet"],
    input: z.object({
      spreadsheet: spreadsheetRef,
      range: z.string().min(1).optional().describe("The sheet, and the start cell if not A1: `Sheet1`, `Sheet1!B1`, or `B1` on the default sheet"),
      values: rows,
    }),
    async run(context, input) {
      const { id, sheet, cells } = await sheetOf(context, input.spreadsheet, input.range);
      const data = await feishuData(context, `/sheets/v2/spreadsheets/${id}/values_append`, {
        method: "POST",
        query: { insertDataOption: "INSERT_ROWS" },
        body: { valueRange: { range: `${sheet.sheet_id}!${writtenCells(cells?.split(":")[0] ?? null, input.values)}`, values: input.values } },
      });
      const updates = data.updates as { updatedRange?: string; updatedRows?: number } | undefined;
      return { sheetId: sheet.sheet_id, range: updates?.updatedRange ? titled(updates.updatedRange, sheet) : null, updatedRows: updates?.updatedRows ?? null };
    },
  }),
};
