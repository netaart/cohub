import { extname } from "node:path";
import { SYSTEM_PROMPT_EXTENSIONS, MAX_SYSTEM_PROMPT_CHARS } from "@cohub/protocol";
import { RequestError, type RequestErrorStatus } from "../lib/request-error.js";
import type { SpaceFsVisibility } from "@cohub/core/space-fs";
import { readSpaceFile, SpaceFsError, spaceFsJsonError } from "../space-fs-backend.js";

const EXTENSIONS = new Set<string>(SYSTEM_PROMPT_EXTENSIONS);

const failure = (path: string, status: number, code: string, message: string) =>
  new RequestError(status as RequestErrorStatus, code.startsWith("system_prompt_") ? code : `system_prompt_${code}`, `System prompt load failed (${path}): ${message}`, { path, causeCode: code });

export async function loadSpaceSystemPrompt(spaceId: string, rawPath: string, visibility: SpaceFsVisibility = "full"): Promise<{ path: string; text: string }> {
  const path = rawPath.trim();
  const extension = extname(path).toLowerCase();
  if (extension && !EXTENSIONS.has(extension)) {
    throw new RequestError(400, "system_prompt_invalid", `System prompt must be ${SYSTEM_PROMPT_EXTENSIONS.join("/")} (got ${extension}).`, {
      path,
      extension,
      allowedExtensions: [...SYSTEM_PROMPT_EXTENSIONS],
    });
  }

  let file: Awaited<ReturnType<typeof readSpaceFile>>;
  try {
    file = await readSpaceFile(spaceId, path, { visibility });
  } catch (error) {
    if (error instanceof SpaceFsError) {
      if (error.code === "path_not_found" || error.status === 404) {
        throw new RequestError(404, "system_prompt_not_found", `System prompt not found: ${path}`, { path, causeCode: error.code });
      }
      throw failure(path, error.status, error.code, error.message);
    }
    const { status, body } = spaceFsJsonError(error);
    throw failure(path, status, body.code, body.message);
  }
  if (!("content" in file) || typeof file.content !== "string") {
    throw new RequestError(503, "system_prompt_preparing", `System prompt not ready: ${path}`, { path });
  }
  if (file.delivery === "url" || file.kind === "binary") {
    throw new RequestError(400, "system_prompt_unsupported", `System prompt is binary or too large for inline load: ${path}`, {
      path,
      kind: file.kind,
      delivery: file.delivery,
    });
  }
  if (file.content.length > MAX_SYSTEM_PROMPT_CHARS) {
    throw new RequestError(413, "system_prompt_too_large", `System prompt exceeds ${MAX_SYSTEM_PROMPT_CHARS} characters (${file.content.length}).`, {
      path,
      charCount: file.content.length,
      maxChars: MAX_SYSTEM_PROMPT_CHARS,
    });
  }
  return { path, text: file.content };
}
