import { applyBoardPatchToDocument, type BoardDocument, isBoardPath, parseBoardDocument } from "@neta-art/cohub/board";
import { BOARD_TRANSACTION_INPUT_MAX_BYTES, parseBoardJsonObject, readBoardJsonObject } from "./board-command-support.js";
import { settleBoardDocument } from "./board-media.js";
import { createClient } from "./client.js";
import { resolveSpacePath } from "./space.js";

export type BoardSource = {
  document: BoardDocument;
  boardId: string;
  title: string | null;
};

export async function boardTarget(spaceId: string, target: string): Promise<string> {
  return isBoardPath(target) ? resolveSpacePath(spaceId, target) : target;
}

export async function loadBoardDocument(spaceId: string, target: string): Promise<BoardSource> {
  const board = await createClient().space(spaceId).boards.open(await boardTarget(spaceId, target));
  let result = await board.get();
  const snapshot = result;
  const items = { ...result.items };
  while (result.next) {
    result = await board.get({ only: ["items"], cursor: result.next });
    if (result.version !== snapshot.version) throw new Error("Board changed while reading. Retry the export.");
    Object.assign(items, result.items);
  }
  const parsed = parseBoardDocument({ board: snapshot.board, items, animations: snapshot.animations ?? {} }, { keepUnknown: true });
  if (!parsed.ok) throw new Error(`Board ${result.id} could not be read: ${parsed.diagnostics[0]?.path}: ${parsed.diagnostics[0]?.message}`);
  return { document: parsed.document, boardId: result.id, title: result.title };
}

export async function loadPatchedBoardDocument(spaceId: string, target: string, patch?: string): Promise<BoardDocument> {
  const input = patch === undefined
    ? null
    : patch.trimStart().startsWith("{") ? parseBoardJsonObject(patch, "--patch") : await readBoardJsonObject(patch, BOARD_TRANSACTION_INPUT_MAX_BYTES);
  const { document } = await loadBoardDocument(spaceId, target);
  return settleBoardDocument(spaceId, input ? patchBoardDocument(document, input) : document);
}

export function patchBoardDocument(document: BoardDocument, patch: Record<string, unknown>): BoardDocument {
  const result = applyBoardPatchToDocument(document, patch);
  if (!result.ok) throw new Error(`--patch does not apply:\n${result.diagnostics.map((entry) => `${entry.path}: ${entry.message}`).join("\n")}`);
  return result.document;
}
