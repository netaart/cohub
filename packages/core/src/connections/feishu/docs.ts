import * as z from "zod";
import { defineAction, ServiceResponseError, type ConnectorActionDefinition } from "../connector.js";
import { feishuData, pageOf } from "./api.js";
import { insertBlocks, markdownBatches } from "./markdown.js";
import { documentRef, folderRef, folderToken, invalid, pageInput, tokenOf } from "./refs.js";

type CommentElement = { text_run?: { text?: string }; docs_link?: { url?: string }; person?: { user_id?: string } };
type CommentReply = { reply_id: string; user_id?: string; content?: { elements?: CommentElement[] } };
type Comment = { comment_id: string; is_solved?: boolean; reply_list?: { replies?: CommentReply[] } };

const markdown = z.string().min(1).describe("Markdown: headings, lists, quotes, code, todos, tables");
const blockId = z.string().min(1).describe("A block id from list_document_blocks");
const commentText = z.string().min(1).max(10000);

const textElements = (text: string) => [{ type: "text_run", text_run: { text } }];
const plainText = (elements: CommentElement[] = []) =>
  elements.map((element) => element.text_run?.text ?? element.docs_link?.url ?? (element.person?.user_id ? `@${element.person.user_id}` : "")).join("");
const replyOf = (reply: CommentReply) => ({ id: reply.reply_id, author: reply.user_id ?? null, text: plainText(reply.content?.elements) });
const commentsPath = (token: string) => `/drive/v1/files/${encodeURIComponent(token)}/comments`;

export const docsActions: Record<string, ConnectorActionDefinition> = {
  search_docs: defineAction({
    description: "Search the user's documents, sheets, bases and wiki pages by keyword. Up to 20 results a page.",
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
    description: "A document's blocks with their ids, types, text and children. The first block is the document root; its children are the top-level blocks.",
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
    description: "Create a document, optionally filled from Markdown. It goes in the user's root folder unless a folder is given; Markdown images become links to their URLs.",
    effect: "write",
    scopes: ["docx:document:create", "docx:document.block:convert", "docx:document:write_only"],
    input: z.object({
      title: z.string().min(1).max(800),
      folder: folderRef.optional(),
      markdown: markdown.optional(),
    }),
    async run(context, input) {
      const batches = input.markdown ? await markdownBatches(context, input.markdown) : [];
      const data = await feishuData(context, "/docx/v1/documents", {
        method: "POST",
        body: { title: input.title, folder_token: input.folder ? folderToken(input.folder) : undefined },
      });
      const document = data.document as { document_id: string; title?: string; revision_id?: number };
      const revision = await insertBlocks(context, document.document_id, batches);
      return { documentId: document.document_id, title: document.title ?? input.title, revisionId: revision ?? document.revision_id ?? null };
    },
  }),
  append_document: defineAction({
    description: "Append Markdown to the end of a document. Markdown images become links to their URLs; large content goes in several writes, so a failure part-way leaves the earlier part in place.",
    effect: "write",
    scopes: ["docx:document.block:convert", "docx:document:write_only"],
    input: z.object({ document: documentRef, markdown }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const batches = await markdownBatches(context, input.markdown);
      return { documentId: token, revisionId: await insertBlocks(context, token, batches) };
    },
  }),
  insert_document_content: defineAction({
    description: "Insert Markdown at a position in a document. Goes under parent (default: the document root) at index among its children (default: the end); find block ids with list_document_blocks.",
    effect: "write",
    scopes: ["docx:document.block:convert", "docx:document:write_only"],
    input: z.object({
      document: documentRef,
      markdown,
      parent: blockId.optional(),
      index: z.number().int().min(0).optional().describe("Position among the parent's children, 0 for first"),
    }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const batches = await markdownBatches(context, input.markdown);
      return { documentId: token, revisionId: await insertBlocks(context, token, batches, input.parent, input.index) };
    },
  }),
  update_block_text: defineAction({
    description: "Replace a text-like block's text with plain text. Works on text, heading, list, quote, todo and code blocks; find block ids with list_document_blocks.",
    effect: "write",
    scopes: ["docx:document:write_only"],
    input: z.object({ document: documentRef, block: blockId, text: z.string().min(1) }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const data = await feishuData(context, `/docx/v1/documents/${encodeURIComponent(token)}/blocks/${encodeURIComponent(input.block)}`, {
        method: "PATCH",
        query: { document_revision_id: -1 },
        body: { update_text_elements: { elements: [{ text_run: { content: input.text } }] } },
      });
      return { documentId: token, blockId: input.block, revisionId: data.document_revision_id ?? null };
    },
  }),
  delete_blocks: defineAction({
    description: "Delete blocks, with everything inside them. Pass ids of adjacent blocks under one parent, from list_document_blocks.",
    effect: "write",
    scopes: ["docx:document"],
    input: z.object({ document: documentRef, blocks: z.array(blockId).min(1).max(500) }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const document = (await feishuData(context, `/docx/v1/documents/${encodeURIComponent(token)}`)).document as { revision_id?: number } | undefined;
      const revision = document?.revision_id;
      if (typeof revision !== "number") throw new ServiceResponseError(502, "Feishu returned no document revision", document);
      const blockPath = (block: string) => `/docx/v1/documents/${encodeURIComponent(token)}/blocks/${encodeURIComponent(block)}`;
      const blockAt = async (block: string) => (await feishuData(context, blockPath(block), { query: { document_revision_id: revision } })).block as { parent_id?: string; children?: string[] } | undefined;
      const first = await blockAt(input.blocks[0] as string);
      if (!first?.parent_id) throw invalid(`${input.blocks[0]} is the document root or not in this document`);
      const parent = await blockAt(first.parent_id);
      const children = parent?.children ?? [];
      const positions = input.blocks.map((block) => children.indexOf(block)).sort((a, b) => a - b);
      const start = positions[0] ?? -1;
      if (start < 0 || positions.some((position, offset) => position !== start + offset)) {
        throw invalid("The blocks must be adjacent children of one parent: delete separate runs in separate calls");
      }
      const data = await feishuData(context, `${blockPath(first.parent_id)}/children/batch_delete`, {
        method: "DELETE",
        query: { document_revision_id: revision },
        body: { start_index: start, end_index: start + positions.length },
      });
      return { documentId: token, deleted: positions.length, revisionId: data.document_revision_id ?? null };
    },
  }),
  list_comments: defineAction({
    description: "A document's whole-document comments with their replies. Up to 100 a page.",
    effect: "read",
    scopes: ["docs:document.comment:read"],
    input: z.object({ document: documentRef, solved: z.boolean().optional().describe("Only solved, or only unsolved, comments"), ...pageInput(100) }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const data = await feishuData(context, commentsPath(token), {
        query: { file_type: "docx", is_whole: true, is_solved: input.solved, user_id_type: "open_id", page_size: input.pageSize, page_token: input.pageToken },
      });
      const page = pageOf(data);
      return {
        ...page,
        items: (page.items as Comment[]).map((comment) => {
          const [first, ...replies] = comment.reply_list?.replies ?? [];
          return {
            id: comment.comment_id,
            author: first?.user_id ?? null,
            text: plainText(first?.content?.elements),
            solved: comment.is_solved === true,
            replies: replies.map(replyOf),
          };
        }),
      };
    },
  }),
  add_comment: defineAction({
    description: "Add a whole-document comment with plain text.",
    effect: "write",
    scopes: ["docs:document.comment:create"],
    input: z.object({ document: documentRef, text: commentText }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const data = await feishuData(context, commentsPath(token), {
        method: "POST",
        query: { file_type: "docx" },
        body: { reply_list: { replies: [{ content: { elements: textElements(input.text) } }] } },
      });
      return { documentId: token, commentId: data.comment_id ?? null };
    },
  }),
  reply_comment: defineAction({
    description: "Reply to a document comment with plain text. Find comment ids with list_comments.",
    effect: "write",
    scopes: ["docs:document.comment:create"],
    input: z.object({ document: documentRef, comment: z.string().min(1).describe("A comment id"), text: commentText }),
    async run(context, input) {
      const token = await tokenOf(context, input.document, "docx");
      const data = await feishuData(context, `${commentsPath(token)}/${encodeURIComponent(input.comment)}/replies`, {
        method: "POST",
        query: { file_type: "docx" },
        body: { content: { elements: textElements(input.text) } },
      });
      return { documentId: token, commentId: input.comment, replyId: data.reply_id ?? null };
    },
  }),
};
