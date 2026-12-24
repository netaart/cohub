import { CONNECTION_ERROR_CODES as CODES } from "@cohub/protocol";
import * as z from "zod";
import type { ConnectorContext } from "../connector.js";
import { ConnectionError } from "../errors.js";
import { feishuData } from "./api.js";

export type ObjectType = "docx" | "bitable" | "sheet";
type ResolvedObject = { token: string; type: ObjectType | null; params: URLSearchParams };
type WikiNode = { space_id: string; node_token: string; obj_token: string; obj_type: string };

const OBJECTS: Record<ObjectType, { path: string; noun: string }> = {
  docx: { path: "docx", noun: "document" },
  bitable: { path: "base", noun: "base" },
  sheet: { path: "sheets", noun: "spreadsheet" },
};

export const invalid = (message: string) => new ConnectionError(400, CODES.inputInvalid, message);

export const pageInput = (max: number) => ({
  pageSize: z.number().int().min(1).max(max).optional(),
  pageToken: z.string().min(1).optional(),
});

export const batchOf = <T extends z.ZodType>(item: T, max: number, noun: string) =>
  z.array(item).min(1).max(max, `At most ${max} ${noun} per call: split them into several calls`);

export const time = z.iso.datetime({ offset: true }).describe("ISO 8601 with an offset, e.g. 2026-12-12T09:00:00+08:00");

export function linkOf(value: string): URL | null {
  if (!/^https?:\/\//.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    throw invalid(`"${value}" is not a valid link`);
  }
}

export async function wikiNode(context: ConnectorContext, token: string): Promise<WikiNode> {
  const data = await feishuData(context, "/wiki/v2/spaces/get_node", { query: { token, obj_type: "wiki" } });
  const node = data.node as WikiNode | undefined;
  if (!node?.obj_token) throw invalid(`The wiki page ${token} was not found`);
  return node;
}

export async function resolveObject(context: ConnectorContext, ref: string, types: readonly ObjectType[]): Promise<ResolvedObject> {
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

export const tokenOf = async (context: ConnectorContext, ref: string, type: ObjectType) => (await resolveObject(context, ref, [type])).token;

export function folderToken(ref: string): string {
  const value = ref.trim();
  const url = linkOf(value);
  if (!url) return value;
  const [kind, sub, token] = url.pathname.split("/").filter(Boolean);
  if (kind !== "drive" || sub !== "folder" || !token) throw invalid(`${value} is not a folder link (/drive/folder/…)`);
  return token;
}

export async function wikiParent(context: ConnectorContext, ref: string): Promise<{ spaceId: string; nodeToken: string | null }> {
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

export async function currentUserId(context: ConnectorContext): Promise<string> {
  return (await feishuData(context, "/authen/v1/user_info") as { open_id: string }).open_id;
}

export const documentRef = z.string().min(1).describe("A document link (/docx/… or /wiki/…) or document id");
export const folderRef = z.string().min(1).describe("A folder link (/drive/folder/…) or folder token");
