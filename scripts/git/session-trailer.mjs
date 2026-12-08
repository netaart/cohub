import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function formatSessionTrailer(env = process.env) {
  const spaceId = env.COHUB_SPACE_ID?.trim();
  const sessionId = env.COHUB_SESSION_ID?.trim();
  if (!spaceId || !sessionId) return null;
  return `Cohub Session: https://cohub.live/spaces/${spaceId}/sessions/${sessionId}`;
}

export function appendSessionTrailer(rawMessage, env = process.env, commitSource = "") {
  if (commitSource === "merge" || commitSource === "squash") return rawMessage;
  const trailer = formatSessionTrailer(env);
  if (!trailer) return rawMessage;

  const lines = rawMessage.split(/\r?\n/);
  const activeLines = lines.filter((line) => !line.trimStart().startsWith("#"));
  if (activeLines.some((line) => line.trim() === trailer || line.startsWith("Cohub Session: "))) {
    return rawMessage;
  }
  if (activeLines.every((line) => line.trim().length === 0)) {
    return rawMessage;
  }

  const firstCommentIndex = lines.findIndex((line) => line.trimStart().startsWith("#"));
  const bodyLines = firstCommentIndex === -1 ? [...lines] : lines.slice(0, firstCommentIndex);
  const commentLines = firstCommentIndex === -1 ? [] : lines.slice(firstCommentIndex);

  while (bodyLines.length > 0 && bodyLines.at(-1)?.trim() === "") {
    bodyLines.pop();
  }
  bodyLines.push("", trailer, "");

  return [...bodyLines, ...commentLines].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [messageFile, commitSource = ""] = process.argv.slice(2);
  if (messageFile) {
    const original = readFileSync(messageFile, "utf8");
    const updated = appendSessionTrailer(original, process.env, commitSource);
    if (updated !== original) {
      writeFileSync(messageFile, updated, "utf8");
    }
  }
}
