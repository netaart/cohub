import * as z from "zod";
import { defineAction, downloadOf, requireUpload, uploadBlob } from "../connector.js";
import { api, fileId, page, request, resource, scope } from "./api.js";

const read = [scope("drive.readonly")];
const write = [scope("drive")];
const fields = "id,name,mimeType,webViewLink,modifiedTime,size,parents";
const files = "drive/v3/files";
const query = { supportsAllDrives: true, fields };
const target = { file: resource };
const name = z.string().min(1);
const parent = resource.optional();
const parents = (folder?: string) => folder ? [fileId(folder)] : undefined;
const formats = {
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv", md: "text/markdown",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const driveActions = {
  search_files: defineAction({
    description: "Search Drive by name or list a folder. Excludes trashed files; follow nextPageToken.",
    effect: "read", scopes: read, input: z.object({ query: name.optional(), parent, ...page }),
    run(ctx, input) {
      const clauses = ["trashed = false"];
      if (input.query) clauses.push(`name contains '${input.query.replace(/[\\']/g, "\\$&")}'`);
      if (input.parent) clauses.push(`'${fileId(input.parent)}' in parents`);
      return api(ctx, files, { query: { ...query, includeItemsFromAllDrives: true, q: clauses.join(" and "),
        fields: `nextPageToken,incompleteSearch,files(${fields})`, orderBy: "modifiedTime desc", pageSize: input.pageSize, pageToken: input.pageToken } });
    },
  }),
  get_file: defineAction({
    description: "Get Drive file metadata and link.", effect: "read", scopes: read, input: z.object(target),
    run: (ctx, { file }) => api(ctx, `${files}/${fileId(file)}`, { query }),
  }),
  download_file: defineAction({
    description: "Download a Drive file. For Google editors use export_file instead.", effect: "read", scopes: read, file: "download", input: z.object(target),
    async run(ctx, { file }) {
      const id = fileId(file);
      return downloadOf(await request(ctx, `${files}/${id}`, { query: { alt: "media", supportsAllDrives: true } }), id);
    },
  }),
  export_file: defineAction({
    description: "Export a Google document, spreadsheet or presentation. CSV exports the first sheet only.",
    effect: "read", scopes: read, file: "download", input: z.object({ ...target, format: z.enum(["pdf", "txt", "csv", "md", "docx", "xlsx", "pptx"]).default("pdf") }),
    async run(ctx, { file, format }) {
      const id = fileId(file);
      return downloadOf(await request(ctx, `${files}/${id}/export`, { query: { mimeType: formats[format] } }), `${id}.${format}`);
    },
  }),
  upload_file: defineAction({
    description: "Upload a new Drive file without overwriting existing files.", effect: "write", scopes: write, file: "upload", input: z.object({ name: name.optional(), parent }),
    run(ctx, input, upload) {
      const file = requireUpload(upload);
      const boundary = crypto.randomUUID();
      const metadata = { name: input.name ?? file.name, parents: parents(input.parent) };
      const media = uploadBlob(file);
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
        `--${boundary}\r\nContent-Type: ${media.type || "application/octet-stream"}\r\n\r\n`, media, `\r\n--${boundary}--\r\n`,
      ], { type: `multipart/related; boundary=${boundary}` });
      return api(ctx, `upload/${files}`, { query: { ...query, uploadType: "multipart" }, body });
    },
  }),
  create_folder: defineAction({
    description: "Create a Drive folder.", effect: "write", scopes: write, input: z.object({ name, parent }),
    run: (ctx, input) => api(ctx, files, { query, body: { name: input.name, parents: parents(input.parent), mimeType: "application/vnd.google-apps.folder" } }),
  }),
  move_file: defineAction({
    description: "Move a Drive file from its current parent into another folder. Check parents with get_file first.",
    effect: "write", scopes: write, input: z.object({ ...target, from: resource, to: resource }),
    run: (ctx, input) => api(ctx, `${files}/${fileId(input.file)}`, {
      method: "PATCH", query: { ...query, removeParents: fileId(input.from), addParents: fileId(input.to) }, body: {},
    }),
  }),
  copy_file: defineAction({
    description: "Copy a Drive file, optionally into another folder.", effect: "write", scopes: write, input: z.object({ ...target, name: name.optional(), parent }),
    run: (ctx, input) => api(ctx, `${files}/${fileId(input.file)}/copy`, { query, body: { name: input.name, parents: parents(input.parent) } }),
  }),
};
