import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectUploadFiles, planUploadInput } from "../src/commands/spaces.js";

const tempDir = async () => mkdtemp(join(tmpdir(), "cohub-upload-"));

const writeFileTree = async (root: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, content);
  }
};

const relativePaths = async (input: string) =>
  (await planUploadInput(input)).map((file) => file.relativePath).sort();

test("a directory contributes its contents and a file keeps its own name", async () => {
  const root = await tempDir();
  try {
    await writeFileTree(root, {
      "dist/index.html": "html",
      "dist/assets/app.js": "js",
    });
    for (const input of [join(root, "dist"), join(root, "dist", "/")]) {
      assert.deepEqual(await relativePaths(input), ["assets/app.js", "index.html"], input);
    }
    assert.deepEqual(await relativePaths(join(root, "dist", "index.html")), ["index.html"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("several inputs merge without nesting, and colliding paths fail instead of overwriting", async () => {
  const root = await tempDir();
  try {
    await writeFileTree(root, {
      "a/index.html": "a",
      "b/index.html": "b",
      "extra/notes.md": "notes",
    });
    assert.deepEqual((await collectUploadFiles([join(root, "a"), join(root, "extra")])).map((file) => file.relativePath).sort(), [
      "index.html",
      "notes.md",
    ]);
    await assert.rejects(
      () => collectUploadFiles([join(root, "a"), join(root, "b")]),
      /Duplicate upload path "index\.html"/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
