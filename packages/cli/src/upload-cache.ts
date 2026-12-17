import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const FILE = join(homedir(), ".cache", "cohub-cli", "generation-inputs.json");
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;

type Entries = Record<string, { url: string; at: number }>;

let writing = Promise.resolve();

async function fileSha256(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function readEntries(): Promise<Entries> {
  try {
    const parsed = JSON.parse(await readFile(FILE, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Entries : {};
  } catch {
    return {};
  }
}

export async function uploadOnce(input: { spaceId: string; path: string; mimeType: string }, upload: () => Promise<string>): Promise<{ url: string; reused: boolean }> {
  const key = `${input.spaceId}:${input.mimeType}:${await fileSha256(input.path)}`;
  const now = Date.now();
  const cached = (await readEntries())[key];
  if (cached && now - cached.at < TTL_MS) return { url: cached.url, reused: true };
  const url = await upload();
  writing = writing.then(async () => {
    const entries = Object.entries({ ...await readEntries(), [key]: { url, at: now } })
      .filter(([, entry]) => now - entry.at < TTL_MS)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, MAX_ENTRIES);
    await mkdir(dirname(FILE), { recursive: true });
    const temporary = `${FILE}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(Object.fromEntries(entries)));
    await rename(temporary, FILE);
  }).catch(() => {
  });
  await writing;
  return { url, reused: false };
}
