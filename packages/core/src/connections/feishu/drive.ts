import * as z from "zod";
import {
  defineAction,
  downloadOf,
  requireUpload,
  ServiceResponseError,
  uploadBlob,
  type ConnectorActionDefinition,
  type ConnectorContext,
  type ConnectorUpload,
} from "../connector.js";
import { feishuData, feishuFile, pageOf } from "./api.js";
import { folderRef, folderToken, invalid, linkOf, pageInput, resolveObject, wikiNode } from "./refs.js";

const SUBSCRIBABLE = ["docx", "sheet", "bitable"] as const;

async function subscribedFile(context: ConnectorContext, input: { file: string; fileType?: (typeof SUBSCRIBABLE)[number] }) {
  const { token, type } = await resolveObject(context, input.file, SUBSCRIBABLE);
  const fileType = type ?? input.fileType;
  if (!fileType) throw invalid(`fileType is required with a bare token: one of ${SUBSCRIBABLE.join(", ")}`);
  return { path: `/drive/v1/files/${encodeURIComponent(token)}`, fileToken: token, fileType };
}

async function rootFolder(context: ConnectorContext): Promise<string> {
  const data = await feishuData(context, "/drive/explorer/v2/root_folder/meta");
  if (typeof data.token !== "string" || !data.token) throw new ServiceResponseError(502, "Feishu returned no root folder", data);
  return data.token;
}

const UPLOAD_ALL_MAX_BYTES = 20 * 1024 * 1024;

async function uploadedFile(context: ConnectorContext, file: ConnectorUpload, folder: string): Promise<string> {
  const size = file.bytes.byteLength;
  const target = { file_name: file.name, parent_type: "explorer", parent_node: folder, size };
  if (size <= UPLOAD_ALL_MAX_BYTES) {
    const form = new FormData();
    for (const [key, value] of Object.entries(target)) form.set(key, String(value));
    form.set("file", uploadBlob(file), file.name);
    return String((await feishuData(context, "/drive/v1/files/upload_all", { method: "POST", body: form })).file_token);
  }
  const plan = await feishuData(context, "/drive/v1/files/upload_prepare", { method: "POST", body: target }) as { upload_id: string; block_size: number; block_num: number };
  for (let seq = 0; seq < plan.block_num; seq++) {
    const bytes = file.bytes.subarray(seq * plan.block_size, (seq + 1) * plan.block_size);
    const form = new FormData();
    form.set("upload_id", plan.upload_id);
    form.set("seq", String(seq));
    form.set("size", String(bytes.byteLength));
    form.set("file", uploadBlob({ ...file, bytes }), file.name);
    await feishuData(context, "/drive/v1/files/upload_part", { method: "POST", body: form });
  }
  const done = await feishuData(context, "/drive/v1/files/upload_finish", { method: "POST", body: { upload_id: plan.upload_id, block_num: plan.block_num } });
  return String(done.file_token);
}

async function fileLink(context: ConnectorContext, token: string): Promise<string | null> {
  try {
    const data = await feishuData(context, "/drive/v1/metas/batch_query", {
      method: "POST",
      body: { request_docs: [{ doc_token: token, doc_type: "file" }], with_url: true },
    });
    return (data.metas as { url?: string }[] | undefined)?.[0]?.url ?? null;
  } catch {
    return null;
  }
}

async function driveFileToken(context: ConnectorContext, ref: string): Promise<string> {
  const value = ref.trim();
  const url = linkOf(value);
  if (!url) return value;
  const [kind, token] = url.pathname.split("/").filter(Boolean);
  if (kind === "file" && token) return token;
  if (kind === "wiki" && token) {
    const node = await wikiNode(context, token);
    if (node.obj_type !== "file") throw invalid(`The wiki page ${value} is a ${node.obj_type}, not an uploaded file`);
    return node.obj_token;
  }
  throw invalid(`${value} is not a file link (/file/… or /wiki/…). Documents, sheets and bases are online documents, not files`);
}

const fileRef = {
  file: z.string().min(1).describe("A document, spreadsheet or base link (/docx/…, /sheets/…, /base/… or /wiki/…), or a file token with fileType"),
  fileType: z.enum(SUBSCRIBABLE).optional().describe("Needed only with a bare token"),
};

export const driveActions: Record<string, ConnectorActionDefinition> = {
  list_drive_files: defineAction({
    description: "Files, folders and documents in a Drive folder. Without a folder, lists the user's root folder all at once, unpaged.",
    effect: "read",
    scopes: ["space:document:retrieve"],
    input: z.object({ folder: folderRef.optional(), ...pageInput(200) }),
    async run(context, input) {
      const data = await feishuData(context, "/drive/v1/files", {
        query: { folder_token: input.folder ? folderToken(input.folder) : undefined, page_size: input.pageSize, page_token: input.pageToken },
      });
      return pageOf({ items: data.files, has_more: data.has_more, page_token: data.next_page_token });
    },
  }),
  subscribe_document_events: defineAction({
    description: "Hear changes to a document, spreadsheet or base. They arrive on this app's Feishu Bot connection as `document.edited` or `base.records_changed`, in Space hooks on `connection.event`. The user must own or manage the file.",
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
  upload_file: defineAction({
    description: "Upload a file into a Drive folder, or the user's root folder. Up to 50 MB.",
    effect: "write",
    scopes: ["drive:file:upload", "drive:drive.metadata:readonly"],
    file: "upload",
    input: z.object({ folder: folderRef.optional() }),
    async run(context, input, file) {
      const upload = requireUpload(file);
      if (!upload.bytes.byteLength) throw invalid("The file is empty");
      const folder = input.folder ? folderToken(input.folder) : await rootFolder(context);
      const fileToken = await uploadedFile(context, upload, folder);
      return { fileToken, name: upload.name, size: upload.bytes.byteLength, url: await fileLink(context, fileToken) };
    },
  }),
  download_file: defineAction({
    description: "Download a file uploaded to Drive, such as a PDF or image. Documents, sheets and bases are not files.",
    effect: "read",
    scopes: ["drive:file:download"],
    file: "download",
    input: z.object({ file: z.string().min(1).describe("A file link (/file/… or /wiki/…) or file token") }),
    async run(context, input) {
      const token = await driveFileToken(context, input.file);
      const response = await feishuFile(context, `/drive/v1/files/${encodeURIComponent(token)}/download`);
      return downloadOf(response, token);
    },
  }),
};
