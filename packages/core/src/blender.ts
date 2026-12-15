import { constants } from "node:fs";
import { type FileHandle, link, lstat, open } from "node:fs/promises";
import { join } from "node:path";
import type { BlenderRenderSpec } from "@cohub/protocol/task";
import * as z from "zod";

export const blenderEnabled = (space: string, actor: string) =>
  process.env.BLENDER_GRANTS?.split(",").some((pair) => pair.trim() === `${space}/${actor}`) === true;

export const fileVersion = z.object({ path: z.string(), bytes: z.number().int().positive(), stamp: z.string() });
export type FileVersion = z.infer<typeof fileVersion>;
export const MAX_BYTES = 16 * 1024 ** 3;

// Pin each path component on the Linux cloud volume. Never follow a workspace symlink.
async function inParent<T>(root: string, path: string, operation: (target: string) => Promise<T>) {
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) throw new Error("Invalid render path");
  const flags = constants.O_DIRECTORY | constants.O_NOFOLLOW;
  let dir = await open(root, flags);
  try {
    for (const part of parts.slice(0, -1)) {
      const next = await open(join(`/proc/self/fd/${dir.fd}`, part), flags);
      await dir.close();
      dir = next;
    }
    const name = parts.at(-1);
    if (!name) throw new Error("Missing filename");
    return await operation(join(`/proc/self/fd/${dir.fd}`, name));
  } finally {
    await dir.close();
  }
}

export async function readVersion<T>(root: string, path: string, read: (handle: FileHandle, version: FileVersion) => Promise<T>) {
  return inParent(root, path, async (target) => {
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || stat.size <= 0n || stat.size > BigInt(MAX_BYTES)) throw new Error("Invalid render input");
      const result = await read(handle, { path, bytes: Number(stat.size), stamp: `${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}` });
      if ((await handle.stat({ bigint: true })).ctimeNs !== stat.ctimeNs) throw new Error("Input changed during staging");
      return result;
    } finally {
      await handle.close();
    }
  });
}

export async function inspectInputs(root: string, spec: BlenderRenderSpec) {
  const files: FileVersion[] = [];
  let total = 0;
  for (const path of [spec.scene, ...spec.assets]) {
    const version = await readVersion(root, path, async (_, value) => value);
    total += version.bytes;
    if (total > MAX_BYTES) throw new Error("Render inputs exceed 16 GiB");
    files.push(version);
  }
  if (spec.output) await inParent(root, spec.output, async (target) => {
    const entry = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (entry) throw new Error("Output already exists");
  });
  return files;
}

// The staged file is on the same volume, outside the user-writable workspace.
export function publishOutput(root: string, path: string, staged: string) {
  return inParent(root, path, (target) => link(staged, target));
}
