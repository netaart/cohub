import * as z from "zod";
import { defineAction, ServiceResponseError, type ConnectorActionDefinition } from "../connector.js";
import { feishuData, pageOf } from "./api.js";
import { invalid, pageInput, wikiParent } from "./refs.js";

type WikiNode = { space_id: string; node_token: string; obj_token: string; obj_type: string; parent_node_token?: string; title?: string };

const wikiRef = z.string().min(1).describe("A wiki page link (/wiki/…), a space link (/wiki/space/…), a node token or a space id");

function nodeOf(data: Record<string, unknown>) {
  const node = data.node as WikiNode | undefined;
  if (!node?.node_token) throw new ServiceResponseError(502, "Feishu did not return the wiki page", data);
  return {
    spaceId: node.space_id,
    nodeToken: node.node_token,
    parentNodeToken: node.parent_node_token || null,
    objToken: node.obj_token,
    objType: node.obj_type,
    title: node.title ?? null,
  };
}

export const wikiActions: Record<string, ConnectorActionDefinition> = {
  list_wiki_nodes: defineAction({
    description: "Child pages of a wiki page, or top-level pages of a space. Up to 50 a page.",
    effect: "read",
    scopes: ["wiki:node:retrieve", "wiki:node:read"],
    input: z.object({ wiki: wikiRef, ...pageInput(50) }),
    async run(context, input) {
      const { spaceId, nodeToken } = await wikiParent(context, input.wiki);
      const data = await feishuData(context, `/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`, {
        query: { parent_node_token: nodeToken ?? undefined, page_size: input.pageSize, page_token: input.pageToken },
      });
      return { spaceId, parentNodeToken: nodeToken, ...pageOf(data) };
    },
  }),
  create_wiki_node: defineAction({
    description: "Create a wiki page in a space or under a page. A document by default; objToken is the new document, sheet, base or mindnote.",
    effect: "write",
    scopes: ["wiki:node:create", "wiki:node:read"],
    input: z.object({
      parent: wikiRef,
      title: z.string().min(1),
      type: z.enum(["docx", "sheet", "bitable", "mindnote"]).default("docx"),
    }),
    async run(context, input) {
      const { spaceId, nodeToken } = await wikiParent(context, input.parent);
      const data = await feishuData(context, `/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`, {
        method: "POST",
        body: { obj_type: input.type, node_type: "origin", parent_node_token: nodeToken ?? undefined, title: input.title },
      });
      return nodeOf(data);
    },
  }),
  move_wiki_node: defineAction({
    description: "Move a wiki page and its children under a page or space. The target may be in another space.",
    effect: "write",
    scopes: ["wiki:node:move", "wiki:node:read"],
    input: z.object({
      page: z.string().min(1).describe("A wiki page link (/wiki/…) or node token"),
      to: wikiRef,
    }),
    async run(context, input) {
      const source = await wikiParent(context, input.page);
      if (!source.nodeToken) throw invalid(`${input.page} is a wiki space, not a page`);
      const target = await wikiParent(context, input.to);
      const data = await feishuData(context, `/wiki/v2/spaces/${encodeURIComponent(source.spaceId)}/nodes/${encodeURIComponent(source.nodeToken)}/move`, {
        method: "POST",
        body: { target_space_id: target.spaceId, target_parent_token: target.nodeToken ?? undefined },
      });
      return nodeOf(data);
    },
  }),
};
