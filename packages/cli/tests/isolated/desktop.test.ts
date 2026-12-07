import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { resolveCohubEnvironment } from "@neta-art/cohub";
import { Command } from "commander";
import { registerDesktop, resolveOpenSurface, resolveOptionalSpaceId } from "../../src/commands/desktop.js";

const temporaryRoots: string[] = [];

function jwt(payload: Record<string, unknown>): string {
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function openCommand(): Command {
  const program = new Command("cohub").option("-s, --space <id>", "Target space ID");
  registerDesktop(program);
  const open = program.commands.find((command) => command.name() === "desktop")?.commands.find((command) => command.name() === "open");
  assert.ok(open, "desktop open must be registered");
  return open;
}

test("desktop open uses the current directory binding without falling back to Home", async () => {
  const root = await mkdtemp(join(tmpdir(), "cohub-desktop-binding-"));
  temporaryRoots.push(root);
  const bindingsPath = join(root, "runtime-spaces.json");
  const previousToken = process.env.COHUB_EXECUTION_TOKEN;
  const previousSpace = process.env.COHUB_SPACE_ID;
  process.env.COHUB_EXECUTION_TOKEN = jwt({ actorUserId: "user-alice" });
  delete process.env.COHUB_SPACE_ID;
  try {
    await writeFile(bindingsPath, `${JSON.stringify({
      version: 1,
      bindings: [{ root, key: `${resolveCohubEnvironment()}:user-alice`, spaceId: "space-runtime" }],
    })}\n`);
    const open = openCommand();
    assert.equal(await resolveOptionalSpaceId(open, { cwd: root, bindingsPath }), "space-runtime");
    await rm(bindingsPath);
    assert.equal(await resolveOptionalSpaceId(open, { cwd: root, bindingsPath }), undefined);
  } finally {
    if (previousToken === undefined) delete process.env.COHUB_EXECUTION_TOKEN;
    else process.env.COHUB_EXECUTION_TOKEN = previousToken;
    if (previousSpace === undefined) delete process.env.COHUB_SPACE_ID;
    else process.env.COHUB_SPACE_ID = previousSpace;
  }
});

test("the surface comes from --as, then from what the App declared at publish time", () => {
  // Declared overlay opens as an overlay without any flag.
  assert.equal(resolveOpenSurface(undefined, "overlay"), "overlay");
  // An explicit --as always wins over the declaration, in both directions.
  assert.equal(resolveOpenSurface("window", "overlay"), undefined);
  assert.equal(resolveOpenSurface("overlay", "window"), "overlay");
  assert.equal(resolveOpenSurface("overlay", undefined), "overlay");
  // `window` is the implicit default and stays off the wire.
  assert.equal(resolveOpenSurface(undefined, "window"), undefined);
  assert.equal(resolveOpenSurface(undefined, undefined), undefined);
  // Anything unknown from an older or newer App record is ignored.
  assert.equal(resolveOpenSurface(undefined, "popup"), undefined);
});
