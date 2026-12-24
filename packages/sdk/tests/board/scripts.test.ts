import assert from "node:assert/strict";
import { test } from "node:test";
import { createBoardEditor } from "../../src/board/editor/index.js";
import { buildBoardScene } from "../../src/board/model/scene.js";
import { composeBoardScriptItems, scriptTemporaryPrefix, validateBoardScriptCommit } from "../../src/board/model/script-scene.js";
import type { BoardScriptOutput } from "../../src/board/model/script.js";
import { createScriptRuntime } from "../../src/board/render/script-runtime.js";
import { createBoardScriptPointerRouter } from "../../src/board/stage/script-pointer.js";
import { loadBoardScriptSources } from "../../src/board/render/script-modules.js";
import { boardDocument } from "./fixtures.js";

test("script effects stay local, copy excludes temporary items, and commits enforce scope", () => {
  const document = boardDocument({ items: {
    owner: { type: "frame", script: { src: "main.js" } },
    outside: { type: "shape" },
  } });
  const output: BoardScriptOutput = {
    patches: { owner: { position: { x: 500, y: 100 } } },
    world: {}, screen: { hint: { type: "text", props: { text: "Local" } } },
    hits: {}, listens: [], animated: false, version: 1,
  };
  let writes = 0;
  const editor = createBoardEditor({ document, onCommit() { writes++; } });
  try {
    editor.setScriptItems(composeBoardScriptItems(document, buildBoardScene(document), new Map([["owner", output]]), new Map(), { zoom: 2 }));
    assert.deepEqual(editor.scene.get(`${scriptTemporaryPrefix("owner")}~screen`)?.position, { x: 500, y: 100 });
    assert.equal(editor.document.items.owner?.position.x, 0);
    assert.equal(writes, 0);
    editor.setSelection(["owner"]);
    const copied = editor.copySelection();
    assert.deepEqual(Object.keys(copied?.items ?? {}), ["owner"]);
    assert.deepEqual(copied?.origin, { x: 0, y: 0 });
    editor.duplicateSelection();
    const duplicate = editor.document.items[editor.selection[0] ?? ""];
    assert.deepEqual(duplicate?.position, { x: 24, y: 24 });
    assert.equal(duplicate?.z, 3);
    assert.throws(() => validateBoardScriptCommit(document, "owner", { items: { outside: { opacity: 0 } } }), /outside/);
    editor.setScriptItems(new Map());
    assert.equal(editor.scene.items.length, 3);
  } finally { editor.destroy(); }
});

test("DOM modules are rejected before setup executes", () => {
  const document = boardDocument({ items: { owner: { type: "custom", script: { src: "main.js" } } } });
  const item = document.items.owner;
  assert.ok(item);
  const module = { default() { assert.fail("Unexpected execution"); }, mount() {}, draw() {} };
  assert.ok(item.script);
  assert.throws(() => createScriptRuntime(module, { id: "owner", script: item.script, item, items: document.items, width: 100, height: 100 }, { call: async () => undefined, invalidate() {} }), /do not support DOM mount/);
});

test("removing scripts still finishes editor gestures before the fast path resumes", () => {
  const router = createBoardScriptPointerRouter();
  const point = { x: 0, y: 0 };
  const target = { owner: "script", target: "button" };
  router.route("down", 1, null, point);
  assert.equal(router.needsRouting(1, false), true);
  assert.equal(router.route("up", 1, target, point).recipient, null);
  assert.equal(router.needsRouting(1, false), false);
  assert.equal(router.route("move", 1, target, point).recipient, target);
});

test("JSON imports with type json and assets with type bytes, each within its limit", async () => {
  const files: Record<string, string> = {
    "main.js": 'import data from "./data.json" with { type: "json" };\nimport font from "./fonts/hand.woff2" with { type: "bytes" };\nexport const load = () => import("./art.png", { with: { type: "bytes" } });',
    "data.json": '{"levels":[1,2,3]}',
    "typed.js": 'import x from "./x.js" with { type: "json" };',
    "wrong.js": 'import data from "./data.json" with { type: "bytes" };',
  };
  const assets: Record<string, Uint8Array> = { "fonts/hand.woff2": new Uint8Array([1, 2, 3]), "art.png": new Uint8Array(4) };
  const readers = (module = async (path: string) => files[path] ?? "") => ({ module, asset: async (path: string) => assets[path] ?? new Uint8Array() });
  const sources = await loadBoardScriptSources("main.js", readers());
  assert.deepEqual(Object.keys(sources).sort(), ["art.png", "data.json", "fonts/hand.woff2", "main.js"]);
  assert.deepEqual(sources["fonts/hand.woff2"]?.bytes, new Uint8Array([1, 2, 3]));
  const code = sources["main.js"]?.code ?? "";
  assert.deepEqual(sources["main.js"]?.imports.map(({ attributes }) => attributes && code.slice(...attributes)), [' with { type: "json" }', ' with { type: "bytes" }', ', { with: { type: "bytes" } }']);
  await assert.rejects(loadBoardScriptSources("typed.js", readers()), /Only \.json files/);
  await assert.rejects(loadBoardScriptSources("wrong.js", readers()), /Only fonts, images and \.bin files/);
  await assert.rejects(loadBoardScriptSources("main.js", readers(async (path) => (path === "data.json" ? "{" : files[path] ?? ""))), /not valid JSON/);
  await assert.rejects(loadBoardScriptSources("main.js", { module: readers().module, asset: async () => new Uint8Array(32_000_001) }), /32 MB/);
  await assert.rejects(loadBoardScriptSources("main.js", { module: readers().module }), /cannot load assets/);
});

test("a shot scene sits in the animation camera's shot, only while there is one", () => {
  const document = boardDocument({ items: { owner: { type: "shape", position: { x: 300, y: 300 }, script: { src: "main.js" } } } });
  const caption = { type: "text", position: { x: 800, y: 820 }, props: { text: "1993" } };
  const outputs = (shot: boolean) => new Map<string, BoardScriptOutput>([["owner", { patches: {}, world: {}, screen: { caption }, ...(shot ? { shot: true } : {}), hits: {}, listens: [], animated: false, version: 1 }]]);
  const root = `${scriptTemporaryPrefix("owner")}~screen`;
  const camera = { x: -100, y: 40, zoom: 2 };
  const compose = (shot: boolean, screen: Parameters<typeof composeBoardScriptItems>[4]) => composeBoardScriptItems(document, buildBoardScene(document), outputs(shot), new Map(), screen).get(root);

  const shown = compose(true, { ...camera, shot: { x: 200, y: 0, scale: 0.5 } });
  assert.deepEqual(shown?.position, { x: 150, y: -20 });
  assert.equal(shown?.scale, 0.25);
  assert.equal(compose(true, { ...camera, shot: null }), undefined);
  assert.ok(compose(true, { ...camera, shot: { x: 0, y: 0, scale: 1 }, hud: false }));
  assert.equal(compose(false, { ...camera, shot: { x: 0, y: 0, scale: 1 }, hud: false }), undefined);
  assert.ok(compose(false, camera));
});
