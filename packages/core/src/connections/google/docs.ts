import * as z from "zod";
import { defineAction, type ConnectorContext } from "../connector.js";
import { api, fileId, resource, scope } from "./api.js";

const read = [scope("documents.readonly")];
const write = [scope("documents")];
const documents = "docs/v1/documents";
const document = resource;
const text = z.string().min(1);
const targetTab = (ref: string, tabId?: string) => tabId ?? (URL.canParse(ref) ? new URL(ref).searchParams.get("tab") ?? undefined : undefined);
const revisionId = text.optional().describe("Use the revision from get_document to reject concurrent edits");

type Element = {
  paragraph?: { elements?: { textRun?: { content?: string } }[] };
  table?: { tableRows: { tableCells: { content: Element[] }[] }[] };
  tableOfContents?: { content: Element[] };
};
type Tab = { tabId: string; title: string; documentTab?: { body?: { content?: Element[] } }; childTabs?: Tab[] };
type Document = { title: string; documentId: string; revisionId?: string; tabs: Tab[] };

function plain(content: Element[] = []): string {
  return content.map(({ paragraph, table, tableOfContents }) => {
    if (table) {
      const rows = table.tableRows.map((row) => row.tableCells.map((cell) => plain(cell.content).trimEnd()).join("\t"));
      return `${rows.join("\n")}\n`;
    }
    if (tableOfContents) return plain(tableOfContents.content);
    return paragraph?.elements?.map((item) => item.textRun?.content ?? "").join("") ?? "";
  }).join("");
}

function tabs(items: Tab[]): { tabId: string; title: string; text: string }[] {
  return items.flatMap((item) => [{ tabId: item.tabId, title: item.title, text: plain(item.documentTab?.body?.content) }, ...tabs(item.childTabs ?? [])]);
}

function edit(ctx: ConnectorContext, ref: string, request: unknown, requiredRevisionId?: string) {
  return api(ctx, `${documents}/${fileId(ref)}:batchUpdate`, { body: { requests: [request], writeControl: requiredRevisionId ? { requiredRevisionId } : undefined } });
}

export const docsActions = {
  get_document: defineAction({
    description: "Read Google Docs as text per tab, including tables, or get the full structured document.",
    effect: "read", scopes: read, input: z.object({ document, format: z.enum(["text", "structured"]).default("text") }),
    async run(ctx, input) {
      const doc = await api<Document>(ctx, `${documents}/${fileId(input.document)}`, { query: { includeTabsContent: true } });
      return input.format === "structured" ? doc : { documentId: doc.documentId, title: doc.title, revisionId: doc.revisionId, tabs: tabs(doc.tabs) };
    },
  }),
  create_document: defineAction({
    description: "Create a blank Google Doc. Add content with append_document.", effect: "write", scopes: write, input: z.object({ title: text }),
    run: (ctx, body) => api(ctx, documents, { query: { fields: "documentId,title,revisionId" }, body }),
  }),
  append_document: defineAction({
    description: "Append plain text to a Google Doc tab (default: first tab).",
    effect: "write", scopes: write, input: z.object({ document, text, tabId: text.optional(), revisionId }),
    run: (ctx, input) => edit(ctx, input.document, { insertText: { text: input.text, endOfSegmentLocation: { tabId: targetTab(input.document, input.tabId) } } }, input.revisionId),
  }),
  replace_document_text: defineAction({
    description: "Replace all literal matches in the specified or linked tab, otherwise across all tabs.",
    effect: "write", scopes: write, input: z.object({ document, find: text, replace: z.string(), matchCase: z.boolean().default(true), tabId: text.optional(), revisionId }),
    run(ctx, input) {
      const tabId = targetTab(input.document, input.tabId);
      return edit(ctx, input.document, { replaceAllText: {
        containsText: { text: input.find, matchCase: input.matchCase }, replaceText: input.replace,
        tabsCriteria: tabId ? { tabIds: [tabId] } : undefined,
      } }, input.revisionId);
    },
  }),
};
