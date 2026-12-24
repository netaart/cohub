import { CONNECTION_ERROR_CODES as CODES } from "@cohub/protocol";
import { ServiceResponseError, type ConnectorContext } from "../connector.js";
import { ConnectionError } from "../errors.js";
import { feishuData } from "./api.js";

type Block = { block_id: string; block_type: number; children?: string[] } & Record<string, unknown>;
type Batch = { children_id: string[]; descendants: Block[] };

const DESCENDANTS_PER_CALL = 1000;
const TEXT_BLOCK = 2;
const IMAGE_BLOCK = 27;

export async function markdownBatches(context: ConnectorContext, markdown: string): Promise<Batch[]> {
  const data = await feishuData(context, "/docx/v1/documents/blocks/convert", { method: "POST", body: { content_type: "markdown", content: markdown } });
  const blocks = new Map((data.blocks as Block[] | undefined ?? []).map((block) => [block.block_id, block]));
  const images = new Map((data.block_id_to_image_urls as { block_id: string; image_url: string }[] | undefined ?? []).map((image) => [image.block_id, image.image_url]));
  const subtree = (id: string): Block[] => {
    const block = blocks.get(id);
    if (!block) throw new ServiceResponseError(502, `Feishu's Markdown conversion left out block ${id}`, data);
    return [insertable(block, images.get(id)), ...(block.children ?? []).flatMap(subtree)];
  };
  const batches: Batch[] = [];
  for (const root of data.first_level_block_ids as string[] | undefined ?? []) {
    const tree = subtree(root);
    if (tree.length > DESCENDANTS_PER_CALL) {
      throw new ConnectionError(400, CODES.inputInvalid, `One Markdown element (a large table or list) becomes ${tree.length} document blocks; Feishu inserts at most ${DESCENDANTS_PER_CALL} at once. Split it.`);
    }
    const last = batches.at(-1);
    if (last && last.descendants.length + tree.length <= DESCENDANTS_PER_CALL) {
      last.children_id.push(root);
      last.descendants.push(...tree);
    } else {
      batches.push({ children_id: [root], descendants: tree });
    }
  }
  return batches;
}

export async function insertBlocks(context: ConnectorContext, documentId: string, batches: Batch[], parent = documentId, index = -1): Promise<number | null> {
  const path = `/docx/v1/documents/${encodeURIComponent(documentId)}/blocks/${encodeURIComponent(parent)}/descendant`;
  let revision: number | null = null;
  let at = index;
  for (const batch of batches) {
    const data = await feishuData(context, path, { method: "POST", query: { document_revision_id: -1 }, body: { ...batch, index: at } });
    if (at >= 0) at += batch.children_id.length;
    revision = typeof data.document_revision_id === "number" ? data.document_revision_id : revision;
  }
  return revision;
}

function insertable(block: Block, imageUrl: string | undefined): Block {
  const { parent_id: _parent, revision_id: _revision, ...rest } = block;
  if (block.block_type === IMAGE_BLOCK) {
    const url = imageUrl ?? "";
    return {
      block_id: block.block_id,
      block_type: TEXT_BLOCK,
      text: { elements: [{ text_run: { content: url || "image", ...(url ? { text_element_style: { link: { url: encodeURIComponent(url) } } } : {}) } }] },
    };
  }
  const table = rest.table as { property?: Record<string, unknown> } | undefined;
  if (table?.property && "merge_info" in table.property) {
    const { merge_info: _merge, ...property } = table.property;
    return { ...rest, table: { ...table, property } } as Block;
  }
  return rest as Block;
}
