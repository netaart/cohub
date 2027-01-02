# @neta-art/cohub

Cohub SDK for interacting with spaces, sessions, checkpoints, and realtime agent collaboration.

## Install

```bash
npm install @neta-art/cohub
```

## Quick start

```ts
import { createCohubClient } from "@neta-art/cohub";
import type { ContentBlock } from "@neta-art/cohub";

const client = createCohubClient({
  getAccessToken: async () => localStorage.getItem("token"),
});

const content: ContentBlock[] = [{ type: "text", text: "Hello" }];
```

The SDK connects to production by default:

- API: `https://api.cohub.live`
- WebSocket: `wss://gateway.cohub.live/ws`

Use development with `ENV=dev` in Node.js:

```bash
ENV=dev node app.js
```

Or select it explicitly in code:

```ts
const client = createCohubClient({
  env: "dev",
  getAccessToken: async () => localStorage.getItem("token"),
});
```

Development uses:

- API: `https://api-dev.cohub.live`
- WebSocket: `wss://gateway-dev.cohub.live/ws`

Override endpoints for self-hosted deployments or proxies:

```ts
const client = createCohubClient({
  baseUrl: "https://api.example.com",
  webBaseUrl: "https://cohub.example.com",
  getAccessToken: async () => localStorage.getItem("token"),
  websocket: {
    url: "https://gateway.example.com",
  },
  voice: {
    url: "https://gateway.example.com",
  },
});
```

In Node.js, the SDK and CLI share these optional environment variables:

| Variable | Endpoint |
| --- | --- |
| `COHUB_BASE_URL` | API base URL |
| `COHUB_WS_URL` | Realtime gateway URL (`http(s)` or `ws(s)`; `/ws` is added when omitted) |
| `COHUB_WEB_URL` | Web origin for App authorization and CLI links |
| `COHUB_VOICE_WS_URL` | Voice input gateway URL; falls back to `COHUB_WS_URL` with `/asr/ws` |

Explicit client options take precedence over environment variables. Unconfigured
endpoints use the selected environment's defaults. API, web, and gateway addresses
are configured separately; changing `baseUrl` does not change the gateway.

```bash
COHUB_BASE_URL=http://localhost:3000 COHUB_WS_URL=ws://localhost:8080 node app.js
```

## Spaces and sessions

A **Space** is a live, isolated working environment where users and agents create together.

```ts
const created = await client.spaces.create({ name: "Demo" });
const space = client.space(created.space.id);

const sessionResult = await space.sessions.create({ title: "Planning" });
const session = space.session(sessionResult.session.id);

await session.messages.send({
  content: [{ type: "text", text: "Help me plan the next steps" }],
});
```

Pass `creationKey` (1–128 ASCII letters, digits, dots, underscores or hyphens) to `space.sessions.create()` to prevent duplicates. Reusing a key for the same user and Space returns HTTP 409 without changing the session.

### Cold prompt cache estimates

Use the Turns and selected model catalog entry you already have. The SDK makes
no requests and does not trigger compaction.

```ts
import { estimateColdResend } from "@neta-art/cohub";

const estimate = estimateColdResend(turns, selectedModelEntry, { minCostUsd: 0.5 });
const shouldShowNotice = estimate !== null && Date.now() >= estimate.expiresAt;
```

`minCostUsd` is an inclusive display threshold (default: `1`). It must be a
finite, non-negative number; other values throw `RangeError`. If you combine
full Turns and index items, pass the full Turns first.

The estimate returns `costUsd`, `contextTokens`, `expiresAt` (Unix milliseconds), and `turnId`
for remembering a skipped notice. A model switch is treated as a cold cache, and a chat Turn
that requested `cacheControl.ttl: "1h"` uses the model's long cache lifetime. If there
isn't enough usage, pricing, or cache lifetime data, the helper returns `null`.
Web compacts by default while the estimate is cold; to do the same, pass
`compactFirst: true` with the next immediate agent message to the existing Cohub chat.

## Space files

Use `write` to create or replace a file. To avoid overwriting, supply **one** condition: `exclusive: true` requires a new path; `expected: { size, mtimeMs }` requires an existing version. A conflict returns HTTP 409.

```ts
await space.files.write({ path: "notes.md", content: "Hello", encoding: "utf-8", exclusive: true });

const config = await space.files.get("cohub.json"); // SpaceFile | null
const data = (await config?.json<Config>()) ?? DEFAULT_CONFIG;

const entry = await space.files.stat("assets"); // SpaceFsEntry | null, without reading
const { url } = (await space.files.resolve("cover.png")) ?? {}; // for <img>, <video>
const { response } = await space.files.open("export.zip"); // stream a large file
```

`get(path)` returns `null` only when nothing is at `path`. It waits while a file
is prepared for delivery (`timeoutMs`, default 15 s) and throws `file_preparing`
if it is still not ready, so a slow file is never mistaken for a missing one. A
symlink throws `symlink_not_supported`; `symlinkOf(error)` returns the link for
viewers that show it. A local Runtime follows symlinks instead. Content is read on the first `text()`,
`json()` or `bytes()`: inline content is decoded, CDN-delivered bytes are fetched
without credentials. Check `size` before reading a file you would rather stream.
`mtimeMs` and `size` are the `expected` version for a guarded `write`.

Reads made in the same task become one batched request, and concurrent reads of
a file share one request. `bytes()` of a text file is its UTF-8 encoding; stream
`open()` for the exact bytes. In browsers with
realtime, resolved URLs are remembered per user across reloads, confirmed in the
background and dropped when the file changes; call `clearFileUrlCache()` on
sign-out.

## Uploads

Both `createCohubClient` and `createHttpClient` expose `uploads`. For an immediate upload, pass a browser `File`, a `Blob` with `filename` and `mimeType`, or `await openAsBlob(path)` from `node:fs`. Use `uploads.chatAttachment`, `uploads.generationInput` or `uploads.appSource` (the latter also requires `spaceId` and a UUID `sessionId`). The receipt contains `transferId`, `purpose`, `objectKey` and `publicUrl`, not a temporary PUT credential. Treat a committed URL as public to anyone with the link.

```ts
const asset = await client.uploads.chatAttachment({ file, signal, onProgress: render });
```

For draft attachments, create tasks on selection and keep them outside the view. This **transfers bytes immediately** but does not assemble a publicly accessible object until commit. If files must stay on-device until send, call the immediate API only at send time.

```ts
const tasks = files.map(file => client.uploads.prepareChatAttachment({ file }));
const unsubscribe = tasks.map(task => task.subscribe(render));

// In the send handler, wait for every file to stage before publishing any.
const assets = await client.uploads.commitAll(tasks, { signal: sendSignal });
// On view teardown (not a cancellation):
unsubscribe.forEach(stop => stop());
```

- `task.getSnapshot()` returns a stable snapshot. `subscribe` emits the current snapshot immediately. `loadedBytes` includes in-flight bytes; only `confirmedBytes` have been acknowledged. `speed` is bytes/second. Neither a full bar nor `staged` means the object is available: await `task.commit()` for its receipt. Concurrent commits share a promise.
- `pause()` / `resume()` preserve confirmed parts, `retry()` restarts a failed task and `cancel()` discards an uncommitted draft. Aborting `commit({signal})` or `commitAll(tasks, {signal})` withdraws pending publication without discarding staged parts. Publication already accepted by storage cannot be undone; a batch is not a transaction. Completed siblings keep their receipts. Retry the failed task and call `commitAll` again. No upload method sends a message.
- To resume after a process restart, save `onCheckpoint` values for multipart tasks, scoped by API, user and draft. Pass the latest `checkpoint` with the same immutable file and options on re-selection. The SDK verifies the confirmed ranges using Web Crypto and matches server receipts. Drop checkpoints after completion, cancellation, expiry or `upload_source_changed`. A tab cannot upload while closed.
- `uploads: { concurrency, idleTimeoutMs, put }` in client options configures the shared scheduler. The optional `put({url, headers, body, signal, onProgress})` adapter must honor cancellation, report cumulative bytes per attempt, reject failed responses with `UploadError`, and return the exact `{ etag }` for a part. Do not add API auth to storage requests. Without an adapter browsers use XHR and other runtimes use fetch (progress at part boundaries). A custom `file: {size, read(start, end, signal)}` must return a repeatable `Promise<Blob>` for the requested half-open interval.
- `space.files.uploadEntries({destination, entries, signal, onProgress})` takes `{file, name, relativePath, size}` entries or `{downloadUrl, transferId, name, relativePath, size}` from an existing receipt. It batches, uploads, and waits for guarded installation. For an import error, use the **last** progress snapshot: if `pendingImport` is present, retry with `resumeImport: progress.pendingImport` and `entries: entries.slice(progress.importedFiles)`. This queries the original job instead of uploading over a newer file. A terminal import error clears `pendingImport`; ask the user before starting over because a new plan can replace changed files. Low-level clients can use `finishUpload` and `getUploadStatus`. Existing `publicAssets` and inline `files.upload` contracts remain supported. See [the HTTP contract](https://github.com/netaart/cohub/blob/main/docs/upload-protocol.md) for non-JS clients.

## Chat images

Models take JPEG, PNG, GIF and WebP only. In the browser, prepare an image
before sending it so a BMP, an oversized photo or an EXIF-rotated picture
arrives as an upright WebP of at most 1984 px:

```ts
import { prepareImage } from "@neta-art/cohub/media";

const prepared = await prepareImage(file, { maxEdge: 1984 });
if (prepared.kind === "image") {
	await client.uploads.chatAttachment({ file: prepared.blob, mimeType: prepared.mimeType, filename: prepared.name });
} else {
	// "not_raster" (SVG, PDF…) or "undecodable" (TIFF outside Safari): upload `file` as a file.
}
```

`isPreparableImageFile(file)` tells from the declared type and name whether to
try. The server converts BMP, TIFF and AVIF that arrive unprepared, and a model
never receives an image type it rejects.

## Boards

A Board is one document of `board` settings, `items` and `animations`. It lives
in the Space that created it, its home, and any Space can link it with a `.board`
file. Bind one with `client.boards.byId(boardId)`; every write is a JSON Merge
Patch (`null` deletes, unmentioned fields stay):

```ts
const created = await space.boards.create({
  path: "boards/plan.board",
  title: "Plan",
  document: {
    items: {
      goal: { type: "shape", position: { x: 80, y: 80 }, size: { width: 240, height: 120 }, props: { geometry: "rounded", text: "Ship" } },
    },
  },
});

const board = client.boards.byId(created.id); // or await space.boards.open("boards/plan.board")
const { items, version } = await board.get({ only: ["items"] });
await board.apply({ items: { goal: { props: { text: "Shipped" } } } }, { baseVersion: version });

const stop = board.subscribe({
  changed: (event) => console.log("version", event.payload.version),
  playback: (event) => console.log("playback", event.payload.playback?.status),
});
```

Keep a cached copy current with `sync`: one request that carries only the
changes since the cached version, or the whole Board when they are unavailable.
With `changed: false` the cached `document` is returned as is.

```ts
const { version, document, changed } = await board.sync(cached); // cached: { version, document } | null
```

Task Items show a run by its `taskRunId`. Write only the id; the server fills
the display snapshot from the run and rewrites it when the run finishes, on
every Board that shows it, whichever Space the run is in. Lay a run's results out as media with
`createTaskResultItems`; each result keeps an `origin` leading back to the run.

```ts
const { taskRunId } = await client.generations.create({ spaceId, model, content });
await board.apply({ items: { hero: { type: "task", position: { x: 80, y: 80 }, size: { width: 480, height: 270 }, props: { taskRunId } } } });
```

### Layers

Board is layered by dependency, so each use pulls in only what it needs:

| Import | What it is | Needs |
|---|---|---|
| `@neta-art/cohub/board` | Document model, geometry, item types (`defineBoardItem`, `createBoardRegistry`), export planning | — |
| `@neta-art/cohub/board/replica` | A local copy kept in step with the server, with offline writes | — |
| `@neta-art/cohub/board/editor` | The editor engine: selection, tools, gestures, undo, camera | — |
| `@neta-art/cohub/board/player` | Animation playback | — |
| `@neta-art/cohub/board/presence` | Others on the Board: cursors, selections, gestures, Agent writes | — |
| `@neta-art/cohub/board/render` | Canvas renderers for each item type, and a 3D model viewer | `pixi.js`, `@pixi/3d` for models |
| `@neta-art/cohub/board/stage` | An editor drawn into a DOM element, with input and DOM item views | `pixi.js`, `@pixi/3d` for models |
| `@neta-art/cohub/board/export` | Render a document to an image | `pixi.js` |
| `@neta-art/cohub/board/export/node` | The same in Node.js | `pixi.js`, `@napi-rs/canvas` |
| `@neta-art/cohub/board/testing` | Run a Board's scripts headlessly through taps, drags and pen strokes | `pixi.js`, `@napi-rs/canvas` |

`pixi.js`, `@pixi/3d` and `@napi-rs/canvas` are optional peers: HTTP-only installs,
agents and servers never load them, and `@pixi/3d` loads only once a 3D model shows.

### Embedding an editor

The editor has no framework. Read state through its getters and listen with
`subscribe(channel, listener)`; snapshots keep their identity until they
change, so they work directly with `useSyncExternalStore`. For derived values,
`selectBoardEditor(editor, selector, shallowEqual)` recomputes only when a
channel the selector read changes:

```ts
import { createBoardRegistry, defineBoardItem, worldPoint } from "@neta-art/cohub/board";
import { createBoardEditor, selectBoardEditor } from "@neta-art/cohub/board/editor";
import { createBoardAssetManager, mountBoardStage } from "@neta-art/cohub/board/stage";
import * as z from "zod";

// A business item type. The server stores extension props as they are; the
// schema is checked when the editor creates or edits one.
const order = defineBoardItem({
  type: "acme.order",
  props: z.object({ orderId: z.string(), status: z.enum(["open", "paid"]) }),
  size: { width: 320, height: 200 },
  capabilities: { canRotate: false },
});

// Cached documents and unsent writes survive a reload, and every view of the
// Board shares this one copy until each releases it. Call `claimBoardCaches(userKey)`
// once the user is known: it removes another user's copies. The replica reads the
// Board again after a realtime reconnect and resends writes when the network returns.
const { replica, release } = space.board(boardId).replica({ userKey });

const editor = createBoardEditor({
  document: replica.state.document!,
  registry: createBoardRegistry([order]),
  key: boardId,
  onCommit: (patch) => replica.apply(patch),
});
replica.subscribe((state) => state.document && editor.loadDocument(state.document, boardId));

// Prefer stable media URLs. Existing Space paths remain supported by addFile.
editor.addMedia("https://cdn.example.com/cover.webp", worldPoint(0, 0));
// Supply a kind for sources without a file extension.
editor.addMedia("https://cdn.example.com/media?id=42", worldPoint(400, 0), {
  kind: "video",
  snapshot: { title: "Launch", naturalWidth: 1920, naturalHeight: 1080 },
});

// Media URLs load directly; Space paths resolve through the Space's file URLs,
// which reload pictures when their file changes. A published copy can resolve
// paths against captured artifacts instead.
const source = space.boards.assetSource();
const stage = mountBoardStage(element, {
  editor,
  source,
  assets: createBoardAssetManager(source),
  views: [{
    type: "acme.order",
    // Mount anything: a React root, a Vue app, plain DOM.
    mount: (target, item, context) => {
      const root = createRoot(target);
      const render = (next = item, ctx = context) => root.render(<OrderCard item={next} selected={ctx.selected} />);
      render();
      return { update: render, destroy: () => root.unmount() };
    },
  }],
});

editor.addItem("acme.order", { at: editor.viewCenter(), props: { orderId: "o-1", status: "open" } });

// React: const count = useMemo(() => selectBoardEditor(editor, (e) => e.selection.length), [editor]);
//        useSyncExternalStore(count.subscribe, count.getSnapshot);
```

For draggable DOM item views, use `createBoardPointerGestures(element, { move, end })`
from `board/stage`: call `start(event)` for accepted pointer downs and `cancel()`
on unmount. It follows active pointers outside the element, preserves mouse gestures
when capture is lost, and cancels on window blur or page hide. Forward events through
`context.toPointerEvent` to the editor; keep hover handling separate from active gestures.

Items of a type the client does not know still render as a placeholder, move
and keep every field, so documents written by newer clients are never
rewritten by older ones. For a canvas look instead of DOM, pass renderers to
`createBoardCardRendererResolver` from `board/render` and hand the result to
the stage or to `renderBoardExport` as `renderers`.

### Multiplayer

```ts
import { createBoardPresence } from "@neta-art/cohub/board/presence";

const presence = createBoardPresence({ editor, channel: space.board(boardId), publish: canEdit ? "all" : "none" });
const stage = mountBoardStage(element, { editor, source, assets, presence });
presence.subscribe(() => drawNames(presence.cursors, presence.activities)); // surface pixels
// on unmount: await presence.destroy()
```

The stage sends the cursor and draws others' selections, drags, strokes and
reactions; the host draws names, avatars and Agent markers. One client per Board
saves script commits. Send nothing else through `updateAwareness`: each update
replaces what the client shared before.

### Hosting a Board

Compose the SDK instead of wrapping it, and each release's loading, level of
detail and text work reaches your Board without code changes.

Pictures your own items show go through `itemAsset`. They share the built-in
loader: CDN variants sized to the screen, loads ordered by where the view is
heading, prefetch, compact copies when panned away, device budgets, one cache
and exports. `src` is a Space path, resolved like an image item's, or a URL;
`fit: "cover"` sizes pictures cropped to fill their box by the short edge. When
the data it reads changes for some items, call `invalidateItemAssets(ids)` and
`stage.invalidate({ items: ids })` (omit `ids` when everything changed); call
`invalidatePath` when a file changes:

```ts
const assets = createBoardAssetManager({
  resolveFile: source.resolveFile,
  // undefined keeps the built-in rule; null shows no picture.
  itemAsset: (item) => {
    if (item.type !== "acme.order") return undefined;
    const cover = covers.get(item.props.orderId as string); // "orders/o-1.webp"
    return cover ? { src: cover, fit: "cover" } : null;
  },
});
```

- **Budgets.** Leave `lod`, `prefetch`, `concurrency` and `lruBudget` unset; they
  follow `defaultBoardDeviceBudget()`. Force a tier with
  `boardDeviceBudget(readBoardDeviceSignals(), "low")`.
- **Canvas cards.** Declare `lod` (`{ kind: "media" }` for pictures) and
  `renderFar`, drawn with `drawFarPlate(graphics, item.frame, { fill:
  farPictureTone(item, context) ?? paper })`. Wrap card text with
  `layoutTextLines(text, font, width, { whiteSpace: "normal", maxLines: 2 })`
  and apply `context.textResolution` in the `resolution` hook.
- **Opening cards.** Give a type `activation: "tap"` and handle `onActivate`: a
  quick press opens the card without selecting it, a drag moves it (or pans with
  the hand tool or read-only), and hovering shows a pointer instead of ports. A
  press held in place past `BOARD_INPUT.longPressMs` does nothing: it was a pick-up. A
  press on a selected card reports `selected: true`; the hand tool opens it too. Return
  `false` from `onActivate` to select the card instead. `{ readonly: "tap" }` opens only
  for viewers; built-in media, file and task items work that way. A custom registry's
  `activation(item, readonly, pointerType)` sees the pointer type of the press. Pass
  `handClick: "pick"` to `createBoardEditor` so a mouse click with the hand tool selects
  an item and a click on the selected card opens it, keeping the hand tool. The stage
  drops the click a touch screen sends after a tap that opened something;
  `createGhostClickGuard(window).arm()` does the same for your own overlays.
- **Card keys.** A renderer's `hitAt(item, point, context)` returns `{ action, cursor? }`
  for keys it draws; the stage shows the cursor, passes the hovered key to renderers as
  `context.hoveredHit` and sends clicks to `onHit` on release (return `false` to treat
  it as a press on the card); a drag that starts on a key moves the card, and a finger
  reaches a key within `BOARD_INPUT.touchHitSlop`. Media cards
  report `BOARD_PLAY_MEDIA` this way. `handlesHit(item, action)` names the keys you act
  on; the rest show no cursor and go to the editor.
- **Touch, menus and feedback.** Touch browses with the hand tool: a tap selects and
  switches to select, a tap away from the selection returns to the hand and a drag there
  pans with the selection kept. A touch on a fast fling only stops it. A long press
  lifts the item for the same finger to move. `onContextMenu({ item, world, clientX,
  clientY })` answers a right click, a long press on empty space and a lifted item
  released in place; `onFeedback(kind)` marks `pickup`, `drop`, `menu`, `undo` and
  `redo` (two- and three-finger taps) for haptics or sound. Pass `touchRotation: false`
  to `createBoardEditor` to move and resize by touch and pen without a rotation handle.
- **Keys.** `handleBoardKeyDown(editor, event, host)` runs Figma's bindings (tools,
  history, nudge, `shift+0/1/2` and `+`/`-` zoom, Escape cancelling a drag first);
  `host(command)` performs `copy`, `cut`, `paste` and `export`, and sees every other
  command first: `open` (Enter) falls back to editing the selected item's text. Call
  `handleBoardKeyUp` for the space bar.
- **Frames.** Top-level frames are pages in reading order (`editor.frames`, the same
  array until a frame changes). `editor.goToFrame(id, { present })` shows one and
  `editor.stepFrame("next" | "previous" | "left" | …)` moves on; `editor.frameView`
  (`{ id, present }`) is what a navigator draws, and any other camera move
  ends it. The keys (`N`, arrows, `Space` and page keys while presenting), read-only
  swipes and double clicks, and the presentation mask need no code; render your own
  navigator from that state and set `editor.frameInset` to the screen pixels your
  chrome covers. Regions that are not frames use `boardReadingOrder`,
  `boardRegionNeighbor` and `boardRegionStep` from `@neta-art/cohub/board`.
- **Thresholds.** `BOARD_INPUT` holds the drag slop, tap, long-press and wheel timings
  the stage uses; `src/board/README.md` describes every rule.
- **DOM views.** `viewLayer: "below"` puts them under the canvas, so selection and
  strokes draw over them; views there get no input. It needs `transparent: true`:
  the canvas then draws no backdrop, and the host paints `resolveBoardBackdrop(...)`
  behind it. A view that calls `context.setDrawable(true)` is drawn into the canvas
  where the browser supports HTML-in-Canvas, layered, clipped and faded with the items
  around it; pass `stage.viewTextures` to `renderBoardExport` to export it too. Only
  readable content draws, so allow it only while the view shows no cross-origin frame,
  and set `crossorigin` on images while it may be drawn and `context.canDraw`. Low-tier
  devices skip drawing; `drawViews: false` turns it off.
- **Previews.** Write `preview: { title, excerpt, cover, src }` on your items so
  clients without your renderer, exports and agents show them as cards. Keep it out
  of undo with `editor.commitPatch(patch, { record: false })`.
- **Text editing.** Place the in-place editor with `boardTextEditLayout`, so its
  caret sits on the canvas text:

  ```ts
  const layout = boardTextEditLayout(item, { viewport: editor.camera, scene: editor.scene, style: stage.theme.style, draft });
  // A content-box textarea at layout.left/top, sized layout.width × height, padded by
  // layout.padding, with `rotate(${layout.rotation}deg) scale(${layout.scale})` about its center.
  ```

- **Themes.** Start from a built-in theme and override what differs:
  `{ key: "neta-pixel", ...boardRenderTheme("neta-pixel") }`. `style.frameLabelSize`
  sets frame titles; the editor's title hit box and text editor follow it.
- **Backdrop.** A theme's `backdrop` is the Board's look until the document sets a
  color or image: a `pattern` (`{ kind: "dots", pitch: 24, color }`) and an `image`
  (`{ src, fit: "repeat", tile }`). The stage draws it on the GPU, patterns at a
  constant screen size that merge as the view zooms out, and reports the image's load
  through `onBackdropChange`. `resolveBoardBackdrop(settings, theme)` gives the result
  for previews and exports; the canvas is opaque unless `transparent` is set.
- **Fonts.** Board text measures in `"Geist Variable"`; load
  `@fontsource-variable/geist` so lines match the CLI export.
- **Agent context.** `onViewStateChange` on the editor reports `visibleRect` and
  `selectedNodes`; send them with a prompt as
  `buildViewportContentBlock([{ kind: "board", path, boardId, visibleRect, selectedNodes }])`
  so the agent knows which Board, where and what the user is looking at.
- **Where it opens.** `editor.cameraState()` is the view as the world point at the
  surface center and a zoom, so it survives resizing; keep it wherever you like and
  pass it back to `editor.restoreCameraState(view)` once the surface has a size. A
  view with nothing in sight fits the Board instead and returns `false`.
  `parseBoardLaunch(location.hash)` and `formatBoardLaunch(launch)` read and write
  shareable fragments: `#focus=<itemId>`, `#view=<x>,<y>,<zoom>` and
  `#play=<animationId>&t=<ms>`.
- **Published Boards.** `parsePublishedBoard(json, manifestUrl)` reads a published
  Board's `board.json` into its document, an asset source for its captured files and
  the remote URLs it shows live. Mount it read-only like any other document.
- **Measuring.** `runBoardStageBench(stage)` drives the stage with wheel input and
  reports frame and settle times; `stage.stats()` shows live, far and texture counts.

Release notes for Board changes end with `Hosts:`, naming what an embedding app
must change, or `Hosts: no action`.

### Images

In the browser, `renderBoardExport(renderer, document, options)` from
`board/export` draws with the page's renderer (`stage.renderer`). In Node.js:

```ts
import { createNodeBoardRenderer, exportBoardImageBytes } from "@neta-art/cohub/board/export/node";

const renderer = await createNodeBoardRenderer();
const result = exportBoardImageBytes(renderer, document, { format: "png", scale: 2 });
```

Text layout follows the same split. The renderers measure through a real canvas
and break lines where the browser breaks them in a `<textarea>`
(`white-space: pre-wrap; overflow-wrap: break-word`), so canvas, editor and
selection agree. Called straight off `@neta-art/cohub/board` with no renderer in
play, `layoutBoardText` estimates widths per character — fine for laying out a
board on a server; call `installBoardTextMeasurement` from `board/render` first
if the lines have to match what the editor draws. In a browser, call it again
when a web font Board text uses finishes loading (the stage does this itself).

## Session subscriptions

```ts
const stop = session.subscribe({
  progress(event) {
    console.log("progress", event.payload);
  },
  finalized(event) {
    console.log("done", event.payload);
  },
});

stop();
```

## Space wallets

```ts
const wallet = client.space(spaceId).wallet;
const balance = await wallet.get();
const activity = await wallet.activities(); // older: wallet.activities(activity.nextCursor)

// Funding: tiers (shared by both payment paths) and your transferable balance.
const funding = await wallet.funding();
const tier = funding.tiers[0];

// Pay from purchased personal balance. Reuse the ID to retry an uncertain request.
// Either path takes an optional `appId` to credit a published App of this Space.
const transfer = await wallet.transfer({ id: crypto.randomUUID(), amountUsd: tier.amountUsd });
// transfer.state: "completed" | "processing" | "refunded"; poll wallet.getTransfer(transfer.id).

// Or pay online.
const { checkout, orderId } = await wallet.createOrder({
  id: crypto.randomUUID(), // Persist and reuse this ID when retrying.
  productKey: tier.productKey,
  returnPath: "/spaces/" + spaceId + "/wallet",
});
const confirmation = await wallet.confirmOrder(orderId);

// Hosts: let anyone signed in fund the wallet.
await client.space(spaceId).profile({ fundingEnabled: true });
```

Open `checkout.checkoutUrl` to pay. Confirmation requires the contributor's
session; a payment redirect is not proof of settlement. Only paid balance (credit
purchases and subscription credits) can be transferred; a transfer that cannot be credited is returned to the
original credits automatically. Space funds pay whole
usage charges when sufficient, otherwise the original user's balance is used.
Personal balance transfers and withdrawals are not supported.

## Apps and the App runtime

An **App** (previously *Work*) is a published, shareable web page hosted by
Cohub. When a viewer opens an App, it runs inside a Cohub-managed runtime that
provides short-lived access tokens — no API keys required.

Use the same client's credential when calling your own backend:

```ts
const token = await client.auth.getAccessToken();
if (!token) throw new Error("Sign in to continue.");
const response = await fetch("https://your-backend.example/api/reply", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ input: "Hello" }),
});
```

`auth.getAccessToken({ forceRefresh: true })` requests a fresh credential from
this client's existing provider. Published Apps use their current App session,
including the same runtime authorization state; custom `getAccessToken` options
and sandbox execution credentials retain their existing precedence. No second
runtime or storage inspection is needed. This method does not grant additional
permissions. Send the Bearer credential only to a trusted backend and keep it
out of URLs and logs.

The App runtime APIs — `client.context()`, `client.auth.authorize()`, app
scopes and viewer grants, realtime rooms, callable surface, composer context,
commerce, and App Actions — are documented in one place:

**[App development](https://cohub.live/docs/developers/apps)**

Runtime APIs only work inside a published App; local pages get `null` from
`context()`.

### Balance and activity

`billing.getCredits()` returns the balance with credit sources that can still be spent; pass `{ includeExhausted: true }` to also list depleted and expired ones. `billing.getBalanceActivities({ filter, limit, cursor })` reads activity newest first — usage charges for one operation are combined into a single entry — and returns `nextCursor` until the end of history. `filter` narrows to `usage`, `grant`, or `refund`.

```ts
let cursor: string | null = null;
do {
  const { activities } = await client.billing.getBalanceActivities({ filter: "grant", cursor });
  cursor = activities.nextCursor;
} while (cursor);
```

### Subscription payment recovery

`billing.getSubscription(id)` refreshes the owned subscription, including `renewalRecovery` when the Billing service supports it. `billing.getSubscriptionPaymentAction(id)` obtains the current Stripe Hosted Invoice URL after server-side eligibility checks. A successful payment-page return or cancellation request does not establish paid entitlement or permission to buy again: refresh the subscription and follow its action permissions.

`billing.createOrder` and `billing.createSubscription` accept a stable `purchaseId`. Reuse it with the original request after an uncertain response. When retrying an unpaid purchase, use a new ID only after the old purchase is confirmed closed and unpaid and the user has reviewed the current quote. `confirmCheckout(productKey, checkoutId)` returns `checkoutUrl` for a usable original Checkout and `canRestart` for a confirmed unpaid closed order.

For a replacement subscription, persist the selected plan and old subscription ID
within the user's current browser session, then cancel and inspect the original
subscription. Only an `ended` result with `renewalRecovery.subscribe.allowed`
permits a fresh create. Review current pricing and require another purchase click;
a `200` cancellation receipt or a Checkout return never proves closure or payment.
The old `paymentConflict`, when present on inspection, describes the earlier money
and does not automatically block a new subscription after confirmed close.

Cohub Billing pins the registry-published `@talesofai-billing/sdk@2.5.0`, which
includes `Subscription.renewal_recovery` and `subscriptions.paymentAction`, with
its registry integrity in `packages/billing/scripts/install-sdk.mjs`.
This Beta integration remains WIP and does not deploy Cohub or publish packages.

For new ordinary purchases, Cohub stores the stable purchase ID and request hash
in the existing Order/Subscription Meta. Same-ID retries inspect that exact
resource before reevaluating Discounts or subscription admission. A changed
request with the same ID is rejected; multiple matching resources remain
unresolved. Wallet and legacy purchase calls keep their original behavior.
