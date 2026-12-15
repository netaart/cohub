import { readFile } from "node:fs/promises";
import type { CohubHttpClient, DecisionStateImage } from "@neta-art/cohub";
import { uploadChatImageAsset } from "./avatar.js";
import { readPromptContent } from "./command-input.js";
import { error } from "./output.js";

const REMOTE_URL = /^https?:\/\//i;

export async function readJsonObject(source: string, label: string): Promise<Record<string, unknown>> {
  const text = source.trim().startsWith("{")
    ? source
    : await readFile(source, "utf-8").catch(() => error(`Cannot read ${label}`, source));
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return error(`Invalid ${label}`, "Expected a JSON object or a path to a JSON file");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return error(`Invalid ${label}`, "Expected a JSON object");
  }
  return value as Record<string, unknown>;
}

export function mergeDecisionState(state: unknown, text: string, images: DecisionStateImage[]): unknown {
  if (!text && images.length === 0) return state;
  if (state !== undefined && typeof state !== "string" && !Array.isArray(state)) {
    throw new Error("Cannot combine a JSON object state with text or --image; use a text/image array in --input instead.");
  }
  const parts = [
    ...(Array.isArray(state) ? state : typeof state === "string" ? [state] : []),
    ...(text ? [text] : []),
    ...images,
  ];
  return parts.length === 1 && typeof parts[0] === "string" ? parts[0] : parts;
}

export type QuestionInputOptions = { questions?: string; input?: string; image?: string[] };

export async function readQuestionInput(words: string[], opts: QuestionInputOptions, upload: { client: CohubHttpClient; spaceId: string; stateRequired: boolean }) {
  const base = opts.input ? await readJsonObject(opts.input, "input") : {};
  const questions = opts.questions ? await readJsonObject(opts.questions, "questions") : base.questions;
  if (!questions) return error("Questions required", "Pass --questions or --input");
  const images = opts.image ?? [];
  const text = words.length > 0 || base.state === undefined
    ? await readPromptContent(words, { allowEmpty: !upload.stateRequired || images.length > 0 })
    : "";
  const imageParts = images.map((url) => ({ type: "image_url" as const, image_url: { url } }));
  const state = mergeDecisionState(base.state, text, imageParts);
  await Promise.all(imageParts.map(async (part) => {
    if (!REMOTE_URL.test(part.image_url.url)) {
      part.image_url.url = (await uploadChatImageAsset({ client: upload.client, spaceId: upload.spaceId, path: part.image_url.url })).publicUrl;
    }
  }));
  return { base, questions, state };
}
