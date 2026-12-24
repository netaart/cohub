# Board scripts

Attach a module to an existing item to add behavior. Create a `custom` item when the
module supplies the content, or attach it to the Board itself under `board.scripts`.
All use the same `script` field and runtime.

```json
{
  "items": {
    "figure": {
      "type": "image",
      "props": { "src": "assets/figure.png" },
      "script": { "src": "scripts/motion.js", "params": { "speed": 40 } }
    },
    "chart": {
      "type": "custom",
      "size": { "width": 480, "height": 320 },
      "script": { "src": "scripts/chart.js" }
    }
  }
}
```

Author modules and attach them through the Agent, CLI or SDK. Scripts run and take
input in the editor as for viewers, and in exports; there is no separate interaction mode.
`script.modes` limits a script to some of `edit`, `play` (a Board App or **Play**),
`view` (read-only) and `export`; elsewhere it does not load, draw, present, take input
or broadcast, and switching modes starts or stops it. Games and directed shows usually
take `["play", "view", "export"]`, so editing their Board stays still.
Selecting a scripted item adds **Interactive settings** to its toolbar: controls for
the module's declared `parameters` (saved to `script.params`), the run status or
error, the source file, and **Restart**, which starts that instance fresh.

CLI and SDK use the ordinary Board patch API. To create a complete scripted example
in the current Space workspace:

```sh
mkdir -p scripts
cohub boards examples custom --module > scripts/sparks.js
cohub boards examples custom > custom.json
cohub boards create demo.board -i custom.json
```

Attach a module to an existing item:

```sh
cohub boards schema script
cohub boards apply demo.board '{"items":{"figure":{"script":{"src":"scripts/motion.js","params":{"speed":40}}}}}' --dry-run
cohub boards apply demo.board '{"items":{"figure":{"script":{"src":"scripts/motion.js","params":{"speed":40}}}}}'
```

Modules are `.js` or `.mjs` Space files. Static imports, re-exports and literal dynamic
imports can reference relative modules. Cycles, bare packages, remote imports,
`import.meta` and computed import paths are rejected. Bundle external packages into
Space modules first. A graph is limited to 64 modules and 2 MB of source.

Keep large data, such as sprite sheets or level maps, in `.json` files. Every instance
shares one parsed, frozen copy, where a `.js` data module is parsed again by each
instance that imports it. Fonts (`.woff2`, `.woff`, `.ttf`, `.otf`), images (`.png`,
`.jpg`, `.webp`, `.gif`, `.avif`) and `.bin` files import as a `Uint8Array`, up to
32 MB in all; publishing captures them with the modules. The extension picks the type,
so `with { type: "json" }` and `with { type: "bytes" }` are optional, and bundler output
that drops them loads as is. Scripts on one worker share each import, so treat it as
read-only. Every viewer downloads them: subset a font to the characters it draws, which
takes a CJK font from megabytes to kilobytes:

```js
import sprites from "./sprites.json";
import hand from "./fonts/hand.woff2";
import ink from "./art/ink.webp";

self.fonts.add(await new FontFace("Hand", hand).load());
const art = await createImageBitmap(new Blob([ink]));
```

## One runtime

Modules run in a browser worker with no DOM, everywhere: on screens, in the web
export, and in `cohub boards export`, `simulate` and `profile`, which run them in a
headless Chrome. A module that works in one place works in the others. The worker has
`OffscreenCanvas`, `Path2D`, `DOMMatrix`, `ImageData`, `createImageBitmap`, `FontFace`
with `self.fonts`, `URL`, `TextEncoder`, `TextDecoder`, `atob` and `btoa`; Canvas
text can name `Geist` and `Geist Mono` without loading them. Other fonts differ between
devices: import the ones a drawing depends on.

## Draw without setup

```js
export const animated = true;

export const parameters = {
  amplitude: { type: "number", label: "Amplitude", default: 40, min: 0, max: 120 }
};

export function draw(ctx, { t, width, height, params }) {
  ctx.strokeStyle = "#e67845";
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let x = 0; x <= width; x += 2) {
    const y = height / 2 + Math.sin(x / 40 - t / 800) * params.amplitude;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}
```

`draw()` is synchronous and gets a Canvas 2D context in item-local units. Its frame
contains `t`, `dt`, `width`, `height`, `seed`, `params`, and `state`. Times use
milliseconds. Static drawings need no `animated` export; they redraw when their
input changes or the instance calls `invalidate()`.

Two exports tune drawing. `frameRate` (1–60) limits how often the instance updates
and redraws; `onFrame()` still advances in 60 Hz steps, so motion stays replayable.
`pixelated: true` draws one canvas pixel per board unit and scales without
smoothing, so pixel art stays crisp at any zoom at a fraction of the cost:

```js
export const frameRate = 12;
export const pixelated = true;
```

`draw()` only renders current state: it may be skipped, repeated, or executed at a
different pixel density. Advance state in frame or event handlers. Use the frame's
`width` and `height` for logical dimensions; `ctx.canvas.width` and `height` are
backing pixels and vary with rendering quality.

Keep drawing inside `width` × `height`. Native text items remain editable and measurable by `boards inspect`; text and shapes
painted inside a Canvas are not inspected. When combining them, set explicit `z`
values (for example, custom graphics `0`, native labels `10`).

## Add behavior

```js
export default function (ctx) {
  ctx.state.paused ??= false;
  ctx.hitRegions({ owner: { target: "self", label: "Toggle motion" } });
  ctx.on("click", () => { ctx.state.paused = !ctx.state.paused; });
  ctx.onFrame(({ t }) => {
    if (ctx.state.paused) return;
    ctx.self.present({
      position: {
        x: ctx.self.base.position.x + Math.sin(t / 1000) * 80,
        y: ctx.self.base.position.y
      }
    });
  });
}
```

Every attachment has its own module instances and state. `onFrame()` handlers are
synchronous 60 Hz fixed steps; drawing follows the display schedule. The live clock
pauses with the stage and bounds catch-up after a stalled tab. Use `ctx.random()` for seeded randomness.
Native timers, wall-clock time and `Math.random()` are not replayable.

### Play on a timeline

`script.time` sets the script's clock: `frame.t` and the shader clock follow it, on
screens, while scrubbing the timeline and in exports. Animate it like a video's
`props.time`; `cohub boards place` does so for a scripted item, so the script plays
its own time during its clip and holds outside it:

```sh
cohub boards place film.board --animation cut --targets film --at 0 --duration 2m18s | cohub boards apply film.board -i -
```

A drawing that is a function of time, such as a film, needs nothing more: seeking draws
the frame at once. When the time goes back, a script stepping `onFrame()` starts over
and replays from 0 to rebuild its state.

`present()` replaces this instance's current patch for the target, merging that
patch onto the author/animation values. Passing `null` clears it. It never saves.
It accepts `position`, `size`, `rotation`, `scale`, `opacity`, `style`, `props`,
`z` and `depth`; presenting `z` restacks siblings, e.g. to sort characters by depth,
presenting `depth` lifts, turns and bends an item in perspective (see
[Depth](board.md#depth)), and presenting `props.model` switches a model's clip with a
crossfade (see [Models in motion](board.md#models-in-motion)). A negative
`scale.x` mirrors. Display order is author values, animation, script effects, then
the user's active editing gesture. Keep separate properties under separate owners
when composing scripts. Current document order determines competing script overrides.

Items can leave a scope at any time: another viewer deletes them, a drag moves them
out of the Frame, an undo removes them. Their presentation is dropped silently;
`ctx.items` and `change` events tell the script. Selection and dragging follow what
is shown: dragging a presented item saves the drag onto its authored value, so
derive presented positions from `ctx.self.base` (or `ctx.items`) for edits to stick.

## Compose temporary content

```js
export default function (ctx) {
  const show = () => {
    ctx.scene({
    action: {
      type: "shape",
      position: { x: 0, y: -44 },
      size: { width: 120, height: 32 },
      props: { text: "Reset" }
    }
    }, { space: "screen" });
    ctx.hitRegions({
      owner: { target: "self", label: "Show controls" },
      action: { item: "action", label: "Reset" }
    });
  };
  ctx.hitRegions({ owner: { target: "self", label: "Show controls" } });
  ctx.on("pointerenter", show);
  ctx.on("focus", show);
  ctx.on("click", ({ target }) => {
    if (target === "action") {
      ctx.self.present(null);
      ctx.scene({});
      ctx.hitRegions({ owner: { target: "self", label: "Show controls" } });
    }
  });
}
```

`scene()` replaces one layer of temporary items using regular Board item
definitions. IDs are local to the instance and unique across its layers; local
parent and arrow references are remapped by the host. Items without `z` stack in
declaration order. Only frames contain children. Temporary items cannot attach
scripts, be selected by the editor, enter clipboard subtrees, or become document
changes implicitly. Each instance is limited to 1000 temporary items and 1000 hit
regions, and a scene to 1 MB. Temporary images and videos are bare: only the picture,
with its transparency, and nothing until it loads, in every theme. Set
`props.decoration: "card"` on an item, or `contentDecoration: "card"` on a temporary
frame, for a gallery of works.

The world layer (the default) inherits the owner's transform. The screen layer,
`scene(items, { space: "screen" })`, keeps screen-pixel size above every document
item; it is interaction UI and is excluded from image export. Both layers coexist,
e.g. dust in the world and a toolbar on screen. When the camera tips or turns, the
screen layer stays upright on the screen, and an anchored one follows where its item
shows.

## Shot scenes

Captions, credits, sources and letterboxes belong to the picture, not the screen.
`shot: true` lays a screen scene out in the animation camera's shot instead, in the
pixels of its `viewport` (1600×900 by default), so it frames the same on every window
and in every export:

```js
ctx.scene({
  band: { type: "shape", position: { x: 0, y: 780 }, size: { width: 1600, height: 120 }, style: { fill: "#000", fillOpacity: 0.55 } },
  line: { type: "text", position: { x: 80, y: 812 }, props: { text: "1993 · 二楼第一排", fontSize: 44 }, style: { fill: "#fff" } },
}, { space: "screen", shot: true });
```

It shows while the animation camera directs the view, rides the framed shot while
the timeline is open, and hides once a viewer takes the camera. Camera exports draw it
without `--screen`; other exports leave it out. A shot scene takes no `anchor`.

Menus, tooltips, controllers and characters are ordinary module code. The platform
has no menu or action-list protocol. Use native items and hit regions for controls.
For custom Canvas hotspots:

```js
ctx.hitRegions({
  reset: { x: 12, y: 12, width: 80, height: 32, label: "Reset" }
});
```

`hitRegions()` replaces the instance's input declarations. Use `{ target: "self" }`
for the owner, `{ item: "local-id" }` for a temporary scene item, or a local
rectangle for a Canvas hotspot. Rectangles should lie inside the owner's bounds.
Only declared targets receive script input; attaching a script to a Frame never
captures ordinary descendants. Undeclared temporary decoration is transparent to
input, and ordinary cards remain editable outside declared targets. `{ target:
"self" }` covers the whole box; declare rectangles to cover only the visible parts.

In the editor, a region whose script listens only for `click` takes taps, while a
drag that starts on it moves the item. A region listening for `pointerdown`,
`pointermove` or `pointerup` takes the whole gesture. Holding Shift, Alt, Ctrl or
⌘, or pressing a selection handle, always goes to the editor. Keyboard events reach
a script after a press on one of its regions.

Regions take presses from the select tool and taps from the hand tool (the default
on phones). `tools` opts a region into others, e.g. a canvas you paint into with
the pen; read-only viewers and the play tool reach every region:

```js
ctx.hitRegions({ canvas: { target: "self", tools: ["select", "hand", "draw"] } });
```

A region normally yields to items drawn over it; `over: true` takes presses there too,
such as a deck the drawn cards sit on.

Labels create keyboard focus targets from the same declarations; there is no
implicit focus target for the owner. Event `target` is the declaration's key.

Events include `pointerenter`, `pointerleave`, `pointerdown`,
`pointermove`, `pointerup`, `pointercancel`, `click`, `focus`, `blur`, `keydown`,
and `keyup`. Pointer events carry `point` in the script owner's local coordinates
(including events from anchored screen controls), pointer identity and modifiers;
keyboard events carry `key`. Captured drags continue receiving pointer input.
Pausing scripts or removing a captured hit declaration cancels that script
drag without transferring its remaining input to the editor.

## Observe the host

Subscribe through the same `ctx.on()` API. These events do not capture input:

```js
ctx.on("selectionchange", ({ data }) => {
  ctx.state.selected = data.ids;
});
ctx.on("transformend", ({ data }) => {
  if (!data.cancelled) ctx.state.lastMoved = data.ids;
});
ctx.on("viewchange", ({ data: view }) => {
  // The payload is typed; ctx.view also holds this latest snapshot.
  const { camera, width, height, safeRect } = view;
});
```

Built-in host event payloads are inferred from the event name in TypeScript;
custom event payloads remain `unknown`. View dimensions, camera translation and
safe rectangles use screen pixels; document coordinates remain world units.

Selection events contain the IDs in the script scope and `total`, the size of the
whole selection, so per-item controls can step aside for a multi-selection.
Transform events contain `ids`, `operation` (`move`, `resize`, `rotate`, `arrow`)
and `cancelled`; only local pointer gestures produce them, not remote writes or
animation. Cancellation restores the editor draft. Subscriptions receive an initial
selection/view and then changes. View and selection updates coalesce while a
worker is busy. There is no per-frame geometry request or whole-Board broadcast.

`ctx.items` holds every item in scope as authored. `change` reports what changed
in it, grouped by who changed it: `user` (this viewer), `script` (a script commit)
or `remote` (another client). Duplicates made with ⌘D, strokes drawn into a Frame
and collaborators' edits all arrive this way. React with commits to `user` changes
only: the client that made a `remote` change already handled it, and answering it
again would save twice.

```js
ctx.on("change", ({ data: { added, changed, removed, source } }) => { /* … */ });
```

`model:loaded` reports a model object in scope (`props.model.display: "object"`) whose
model has loaded and now stands on the Board, with `data.id`, once per load. A script
that starts hears of every model already loaded before its first frame; exports and
simulations, which draw every model from the first frame, send one for each model
object in scope then. Wait for it before driving a model's clips or riding its nodes:

```js
ctx.on("model:loaded", ({ data }) => {
  if (data.id === ctx.targets.hero) ctx.present(data.id, { props: { model: { animation: "Wave" } } });
});
```

`gesture` observes this viewer's drawing tools over the owner without taking their
input: `tool` (`draw`, `shape`, `frame`, `arrow`), `phase` (`start`, `update`,
`end`, `cancel`), `points` in owner coordinates, and on `end` the `item` it created
when that item is in scope. Draw a circle with the pen over a Frame and its script
can turn the stroke into something alive:

```js
ctx.on("gesture", ({ data }) => {
  if (data.tool !== "draw" || data.phase !== "end" || !data.item) return;
  ctx.commit({ items: {
    [data.item]: null,
    [`sheep-${data.id}`]: { type: "custom", parent: ctx.self.id, script: { src: "scripts/sheep.js" } },
  } });
});
```

`ctx.view` is null until a view event arrives, and only a script with a `viewchange`
listener receives one, live, in `boards simulate` and in exports alike. Exports and
`boards profile` send what they draw: the camera of `--camera` and `--view` exports, at
its pitch and bearing, otherwise the region at the output's pixels, so code that switches passes by zoom or view draws there as it does
live. They have no user events. The embedding stage may provide a `safeRect` callback to
exclude its chrome, then call `stage.invalidate()` when that area changes. Without
an override, the safe rectangle is the stage surface. Neither view state nor
selection enters the document, history, or shared playback.

## Direct the camera

A script can point the viewer's camera, as a camera track does, by presenting the
reserved id `camera`:

```js
ctx.on("hit", () => { ctx.state.shake = 16; });
ctx.onFrame(() => {
  const hero = ctx.get(ctx.targets.hero);
  ctx.state.shake = Math.max(0, (ctx.state.shake ?? 0) - 1);
  ctx.present("camera", { center: { x: hero.position.x + 120, y: hero.position.y + 120 }, zoom: 1.4, shake: ctx.state.shake });
});
```

It takes the camera track fields: `focus` (an item id, fitted with padding, or a world
rect), `zoom` (pixels per board unit on the animation's `viewport`, 1600×900 by
default, so every screen frames the same view), `center` (a world point), `shake`
(screen pixels), and `pitch` (0–60 degrees toward the horizon) and `bearing` (degrees
clockwise) for a low or turned view (see [Pitch and bearing](board.md#pitch-and-bearing)). Each call replaces this script's camera fields; they override the
animation camera one by one, a later script in document order wins a field, and `null`
lets go. The camera follows in play and read-only
views, and in `--camera` exports. While editing it never moves, so authors keep their
view. When the viewer pans or zooms, they take the camera, at its angle, until **Back to the camera**
or the next playback;
when the script lets go, the view stays where it was. `ctx.view` reports the camera the
viewer sees, with `pitch` and `bearing` while it tips or turns; pointer events keep
reporting the Board point under the pointer; `boards simulate --mode play` reports the directed camera and
`--camera -o` draws the screen following it; the test harness has `board.camera` and `board.view`.

## Sense the device

`ctx.env` describes the viewer and stays current; `envchange` reports changes:

```js
ctx.env; // { mode: "play", pointer: "coarse", orientation: "portrait", angle: 0, reducedMotion: false,
         //   locale: "en", senses: { motion: "on", gamepad: "on", microphone: "ask", camera: "ask", location: "ask" }, ready: true }
ctx.on("envchange", ({ data }) => layout(data.orientation));
```

`mode` is `edit`, `play` (a Board App or **Play**), `view` (read-only) or `export`;
`script.modes` decides which ones run the script at all.
Exports and profiles report `export`, a fine pointer and every source `unavailable`.
`ready` is false while a play or read-only view that just opened waits, at most 1.5 s,
for the model objects in view to load and the scripts in view to draw their first frame;
meanwhile the script clock, `onFrame` and `auto` animations hold at their start. It turns
true, with an `envchange`, once they are done, and is always true while editing and in
exports. Do one-time heavy work, such as building textures, at module top level or in
setup rather than on a later frame, so it lands inside this wait. Module top level runs
once for each instance, so a module placed many times repeats it: keep it to what the
instance draws.

`boards simulate` reports its `--mode` (a tool step switches between `edit` and `play`),
its `--pointer`, the orientation of its `--viewport`, and every source `on`; exports
that run simulate steps report the same.

Scripts run in a worker, where the browser offers no device APIs, so the app reads the
devices and forwards what the browser reports, field for field, as `browser:*` events.
Listening is the whole API: a source starts while some script listens to one of its
events, the Board is on screen and the page visible, and stops otherwise, so a Board
that never listens attaches nothing. While one runs, the screen stays on.

```js
ctx.on("browser:devicemotion", ({ data }) => data.rotationRate);      // DeviceMotionEvent
ctx.on("browser:deviceorientation", ({ data }) => data.alpha);        // also …absolute
ctx.on("browser:gamepads", ({ data }) => data.pads[0]?.axes);         // navigator.getGamepads()
ctx.on("browser:audio", ({ data }) => analyse(data.samples, data.sampleRate)); // mono PCM, ~20 ms
ctx.on("browser:video", ({ data }) => { ctx.state.frame = data.frame; ctx.invalidate(); }); // ImageBitmap
ctx.on("browser:position", ({ data }) => center(data.coords.latitude, data.coords.longitude));
```

Motion arrives in device axes and the browser's units, one event per reading; turn it
by `ctx.env.angle` for screen axes. Gamepads, positions and camera frames keep only the
latest reading while a worker is busy. A camera frame stays usable until the next one
arrives, up to 30 a second; draw it in `draw()`.

`senses` says what listening would bring: `on`, `ask`, `denied` or `unavailable`.
Motion and gamepads need nothing else, except that iOS asks for motion on the viewer's
first tap on the Board, and a pad appears once a button is pressed. The microphone,
camera and location also need the viewer's consent for this Board, which the Cohub app
asks for while a script listens and remembers on the device; every Board shares one
origin, so the browser's own grant cannot tell them apart. Show your own hint while a
source is `ask`, and a fallback for `denied` and `unavailable`.

Readings go only to scripts on this device; Cohub never saves or shares them. What a
script commits or sends from them is its own: a commit does not count as the viewer's
input, so it saves through one live editor, as from `onFrame()`, and in a Board App only
to the visitor's own copy. Save and send no more than the Board needs. In play, keys
without modifiers reach every script listening for `keydown` or `keyup` unless a field
or button has focus, for WASD and arrow controls.

Live Boards may also `fetch()` and open `WebSocket`s from scripts, to reach a service or
link devices. Exports and simulations have no network.

The Cohub app also provides outputs:

```js
ctx.capabilities.call("navigator.vibrate", [12, 24, 12]);
ctx.capabilities.call("haptics", { kind: "confirm" }); // tick | confirm | reject | longPress
ctx.capabilities.call("fullscreen", { orientation: "landscape" }); // { exit: true } leaves
```

`haptics` also reaches the native engines of the Cohub apps, where `navigator.vibrate`
does nothing, such as on iPhone. Fullscreen works in play and read-only views and
resolves true once entered; when the browser needs a tap it waits for the viewer's next
tap on the Board. Exports provide none of these, so check `capabilities.has()` first.

### Record and replay input

**Record input** in Board settings, under Board scripts, records the browser input scripts
receive, apart from camera frames, into `<board>.inputs/<time>.json` next to the Board.
A recording stops by itself at about 9 MB, half a minute of microphone or many minutes
of motion.
A video export can replay the latest recording, and so can the CLI:

```bash
cohub boards export wand.board --animation demo --at 0:10s:33ms --inputs wand.inputs/2026-11-08-09-30-00.json -o demo.mp4
cohub boards simulate wand.board '{"steps":[{"inputs":"wand.inputs/2026-11-08-09-30-00.json"}]}'
```

Inputs replay from time 0, each in the frame it was recorded in, so the export moves
as the Board did live. `--inputs` also takes a simulate steps file (`{"steps": [...]}`):
the export then runs the steps as `simulate` does and draws `--at` times of its clock. `simulate` turns every source on, delivers one event with
`{"input": "browser:devicemotion", "data": {…}}` and replays a recording with
`{"inputs": "…"}`; the test harness has `board.input(type, data)` and `board.replay(log)`.

## Anchor screen UI

Screen scenes default to the owner's origin. An explicit anchor follows another
scoped document item, including parent transforms and editing gestures:

```js
ctx.scene({
  hint: { type: "text", position: { x: 12, y: 0 }, props: { text: "Ready" } }
}, {
  space: "screen",
  anchor: { item: ctx.targets.card, point: { x: 1, y: 0 } }
});
```

The anchor point uses normalized local box coordinates (0–1); scene positions
remain screen-pixel offsets. Missing anchors hide the scene, and references
outside scope are rejected. Screen UI stays excluded from image export. The SDK's
`placeBoardOverlay({ anchor, size, safeRect, placements?, gap? })` is a pure helper
for choosing a side and clamping position. It returns `position`, `placement`, and
`availableSize`; it never changes the camera or resizes content automatically.


## Coordinate items and save deliberately

Frame scripts can read and present their descendants. Explicit references expand
the scope without granting access to the whole Board:

```json
{"script":{"src":"scripts/controller.js","targets":{"label":"caption"}}}
```

```js
ctx.present(ctx.targets.label, { props: { text: "Ready" } });
await ctx.emit(ctx.targets.label, "refresh", { value: 42 });
```

`get(id)` reads author values in scope. `emit` also reaches any Board script by its
key, so a Frame can hand a cast or a hit to a script drawing over the whole view.
Custom events are local to the viewer. Exports deliver them too, in the same host and
in document order, and finish handling them before time moves on, so a hand-off shows in
the exported frame.

A handler may answer an emitted event with emits of its own, back to the sender
included. Each such answer counts one deeper; past 16 in a row the `emit` rejects and
says so, rather than letting two scripts that keep answering each other stall the
Board. Emit from `onFrame()` to send on the next step instead. An instance holds at most
128 waiting events; an emit to a full queue rejects as well. `boards simulate` lists
rejected emits under `warnings`.
Missing references grant no access. Duplicating items remaps references when the
referenced item is included in the copy. Copy, cut and duplicate exclude local script
presentation effects and temporary items, including effects on parent transforms
and arrow targets; animation editing keeps its existing copy behavior.

Persist with `commit()`:

```js
ctx.on("click", async () => {
  await ctx.commit({ items: { [ctx.self.id]: { opacity: 0.5 } } });
});
```

Commits can modify existing scoped items or create children of scoped frames.
They cannot change existing item types or reparent existing items. They may attach
a module that already runs in their scope, so a script can spawn living copies of
itself or its siblings but never introduce new code.

Every editor runs the scripts, so commits are routed by what caused them. A commit
made within 5 seconds of this viewer's input to the instance (a press, a key, a
drag it ended, an edit or stroke it observed, or an `emit` from a script that had such
input) saves right away on this client and enters its undo history. Any other
commit, including every commit made in an `onFrame()` step, is autonomous: one live
editor whose mode runs the script writes it, outside the undo history, and the others
resolve `false`. Commits coalesce into at most ten writes a second for input and one
for autonomous work, and wait while the user is mid-gesture or editing text. Present
every frame, commit when things settle. Other
clients receive document changes; hover, simulation state and temporary scenes
stay local unless a script broadcasts them. Read-only viewers cannot commit, and `ctx.capabilities.has("board.commit")`
is false for them.

### Board Apps

A published Board App opens in play: each visitor gets their own copy of the
Board, where dragging an unlocked item moves it, dragging elsewhere pans, and script
regions take every press. Their changes and commits stay on their device, saved per
App version, so a new version starts fresh. Lock what visitors should not move.
Keep progress that should survive a reload in the document, such as item
`metadata`; `ctx.state` starts over. Editors try the same thing with **Play** on a
scripted Board, and `cohub boards simulate` with `{"tool": "play"}`.

`layoutText({ text, fontSize?, fontWeight?, font?, lineHeight?, width? })` resolves
to the size a native text item would take, for laying out controls.

`preload([src | { src, width?, height? }])` loads up to 16 images at a time before a scene shows
them, at their size on the Board up to the view (the whole view when omitted), and resolves to
`{ loaded, failed }` once each has loaded or failed, at most 15 s. Await it before a
reveal; a shared playback started with `--preroll` also waits for it on every screen.
Exports load everything anyway, so there it resolves at once.

```js
const colossus = { type: "image", props: { src: "art/colossus.png" }, size: { width: 1600, height: 2400 } };
const loaded = ctx.preload([{ src: colossus.props.src, ...colossus.size }]);
ctx.on("reveal", async () => {
  await loaded;
  ctx.scene({ colossus });
});
```

## Share effects with other viewers

Each viewer runs the scripts on their own screen, so a spark drawn for a click shows
only where the click happened. `broadcast()` delivers a custom event to the same
script on every viewer's screen, this one included, so the effect of one viewer's
input reaches everyone:

```js
ctx.on("click", ({ point }) => ctx.broadcast("burst", point));
ctx.on("burst", ({ data, peer }) => spawnSparks(data, peer?.color ?? "#e67845"));
```

`peer` is `null` on the sender's screen and `{ id, actorId, name, color }` elsewhere;
`color` is the viewer's cursor color. `id` is one screen: the same account on another
device or tab is another peer with its own `id` and the same `actorId`, so key players
by `id` and group people by `actorId`. Broadcasts are effects, not data: up to 1024
characters of JSON, about ten a second per viewer, dropped past that, while the page
is hidden, and for viewers who join later. Read-only viewers and App visitors
broadcast too. Keep anything that should last in the document: a handler of another
viewer's broadcast cannot `commit()` or `broadcast()` while it runs, because the
sender already saved what its own handler committed. After an `await` the guard no
longer knows the cause, so a commit there is unguarded and may save twice: answer
broadcasts with presentation only. Unlike `emit()`, which reaches other scripts on this screen
reliably, a broadcast is lossy and resolves without an answer. Exports, simulations
and tests deliver it only to the sender.

For effects that follow other viewers, such as a lantern around each cursor, listen
for `peerschange`. `ctx.peers` then lists them with `point` in the owner's
coordinates (null without a cursor), `pointerType` and `pressed`, updated about 25
times a second:

```js
ctx.on("peerschange", ({ data }) => { ctx.state.peers = data; ctx.invalidate(); });
```

`cohub boards examples custom --module` combines both. In tests, `board.broadcasts`
lists what scripts sent, `board.broadcast(owner, type, data, from)` delivers another
viewer's broadcast, and `board.peers([...])` sets the others; `boards simulate` has
`peers` and `broadcast` steps.

## Script the whole Board

A module can also belong to the Board itself, under `board.scripts`. It reaches every
item, sees every change and draws over the whole view, so weather, lighting or a
game loop needs no frame around everything:

```json
{"board":{"scripts":{"rain":{"src":"scripts/rain.js","params":{"density":0.8}}}}}
```

Keys share the id space of items and animations, and a Board takes at most 32 of
its own scripts. A track whose `target` is the script's id animates its params, so a
storm can build through a chapter; on an item, the property is `script.params.<name>`:

```json
{"target": "rain", "property": "params.density", "keyframes": [{"at": 0, "value": 0.1}, {"at": 4000, "value": 1}]}
{"target": "swamp", "property": "script.params.depth", "keyframes": [{"at": 0, "value": 0}, {"at": 4000, "value": 1}]}
```

Removing the script needs `--cascade` to drop such tracks too. Params, whether edited
or animated, reach a running instance without restarting it. They run before item scripts, so an item's own script has the last
word on what it presents. The Board has no box, so `ctx.self.base` is null, the
frame's `width` and `height` are 0, and the module draws with `shader` passes or
`scene()` rather than `draw()`. Its world scene sits over every item; its screen
scene starts at the view's top-left unless anchored. It takes input only on its
scene items, never on `self`, and may commit new top-level items. The web app lists
these scripts under **Board appearance**, where they can be added, paused, tuned
and restarted.

Every script, whatever its scope, receives document changes incrementally: an
edit costs the worker what it changed, not the size of the Board.

## Draw on the GPU

`shader` puts WebGL 2 passes next to an item, or over the whole view for a Board
script. A module that only declares a shader is evaluated once; from then on it
runs entirely on the GPU, with no message per frame:

```js
export const animated = true;
export const parameters = { tint: { type: "color", default: "teal" } };

export const shader = {
  layer: "above",
  passes: [{ glsl: `
    #include "cohub:noise"
    vec4 effect(Fragment f) {
      float glow = fbm(f.local * 0.02 + board.time * 0.3, 4);
      return vec4(params.tint.rgb, glow * 0.6);
    }` }],
};
```

`layer` places the passes, up to 16, `above` (the default) or `below` the owner and its
contents, or makes them a `filter` that transforms the owner's pixels, which each
pass reads with `scene(uv)`. A Board script's filter transforms every item, across the
whole view. A pass may set its own `layer`, so one script can paint a background below
and bend the picture above. Passes draw one quad over the box; with `sprites: n` a
pass draws `n` instanced quads that `Sprite sprite(int id)` places, for particles,
rain or confetti without a draw call each. A box pass whose picture changes only every
few units, such as pixel art or a map, takes `texel: 6`: it shades once per 6×6-unit
cell on a grid from the box's origin and scales up without smoothing, so zooming in
costs nothing more.

A Frame's own passes follow its `props.clip`: a clipping Frame (the default) keeps
below, above and filter output inside its box, as it does its children, so rain stays
in its world; with `clip: false` sprites may fall past its edges. A filter covers the
Frame's bounding box.

A pass with a `name` can be switched from setup code; `enabled: false` starts it off.
A pass that is off costs nothing, so keep heavy effects, above all a full-view
filter, off until they show:

```js
export const shader = {
  passes: [
    { layer: "below", glsl: GROUND },
    { layer: "filter", name: "shatter", enabled: false, glsl: SHATTER },
  ],
};
export default function (ctx) {
  ctx.on("click", () => ctx.passes({ shatter: true }));
}
```

Shaders are written in GLSL ES 3.00 as functions; Cohub owns every declaration:

| Name | What it is |
|---|---|
| `vec4 effect(Fragment f)` | A pass's color, unpremultiplied. `f.uv` is 0–1 across the box or sprite, `f.local` the position in owner units (world units for a Board script), `f.color` and `f.data` come from the sprite. |
| `Sprite sprite(int id)` | Where sprite `id` goes: `position`, `size`, `rotation` (radians), `color`, `data` and `visible`, in local units. `makeSprite(position, size)` fills the rest. |
| `board` | `time` and `delta` in seconds on the script clock, `frame` (60 Hz steps), `size` (the box; the view for a Board script), `view` (the visible rectangle in local units), `resolution`, `zoom`, `seed`, `quality` and `dark`. |
| `params.*` | Number and boolean parameters as `float`, colors as `vec4` resolved for the viewer's theme. |
| `uniforms.*` | Values declared in `shader.uniforms`, such as `{ drops: "vec4[32]" }`, and set from setup code with `ctx.uniforms({ drops })`. At most 128 vectors. |
| `#include "cohub:…"` | `hash` (identical on every GPU), `noise`, `shapes` (signed distances) and `color`. |

The same source compiles for both stages; guard stage-only code with
`#ifdef COHUB_FRAGMENT`. Uniform, input and output declarations, `#version`,
`#extension`, and `while` or `do` loops are rejected; every `for` loop shares a
budget of 65536 iterations per invocation, so no shader can hang the GPU. Compile
errors name the pass and the line in your source.

### Bend in depth

An item whose `depth.bend.kind` is `custom` takes its shape from the `bend` its own
script module exports: GLSL with the same rules and includes as shader passes,
defining the offset of each point in board units (x right, y down, z toward the
viewer):

```js
export const bend = {
  glsl: `
vec3 bend(vec2 uv, vec2 size, float amount, float phase) {
  float r = length((uv - 0.5) * 2.0);
  return vec3(0.0, 0.0, amount * min(size.x, size.y) * 0.07 * sin(r * 14.0 - phase) * exp(-r * 1.6));
}`,
};
```

`uv` runs 0–1 across the item, `size` is its box, and `amount` and `phase` come
from `depth.bend`, so tracks and `present()` drive it. The surface is shaded from
its bent shape. It bends on the GPU, so hit tests and shadows use the surface
before it bends; a bend that fails to compile reports its error and the item stays
unbent.

### Surfaces

`surfaces: true` provides `surface(local)`: the `distance` to the nearest edge of
the Board's items (negative inside), the outward `normal` and whether the point is
`inside`. Frames, arrows, drawings, effects, text and items that blend as light
(`screen` or `add`) are left out, as is the owner. Shapes keep their outline. The
field follows animation and edits, so motion can collide with cards:

```glsl
// March a falling drop down to the first card below it.
float travelled = 0.0;
for (int i = 0; i < 40; i++) {
  float gap = surface(start + vec2(0.0, travelled)).distance;
  if (gap < 1.0 / board.zoom) break;
  travelled += gap;
}
```

`cohub boards examples rain --module` prints a complete Board script: rain over the
whole view whose drops splash and bounce off the top of every card.

### State

`state: { width, height, glsl }` keeps a texture that `vec4 simulate(Fragment f)`
advances in fixed 60 Hz steps from its previous value, `state(uv)`. Every pass reads
it too, by texture coordinate with `state(uv)` or by position with `stateAt(f.local)`:
ripples, trails, fluids, cellular automata. It covers the owner's box; a Board
script's state covers the view, like glass in front of it. Give `bounds: { x, y,
width, height }` in owner units (world units for a Board script) to pin it to an
area instead, such as puddles that stay where they fell. `precision: "byte"` stores
8 bits per channel instead of half floats.

Seeking backwards or exporting a single frame replays the steps from the start (at
most ten minutes of them) with that moment's inputs, so results are the same
everywhere; replays keep checkpoints, so a later replay with the same inputs resumes
from the nearest one. A frame sequence or video continues each frame's simulation from
the last, so when params are animated the state carries their history, as on the live
Board.

### Performance and fallbacks

Off screen, an instance that presents nothing but its own item steps four times a
second; `onFrame()` still runs every 60 Hz step in between, so its state is the same.
Shaders render only while their owner is drawn and on screen; `board.quality`
(lower on phones, and lowered while frames fall behind what the display shows)
scales sprite counts and the resolution of full-box passes, which shade at most 1.5
device pixels per CSS pixel and scale up; reduced motion holds the clock and stops
redrawing. Programs compile in the background where the browser allows, and a
changed shader keeps drawing its previous version until the new one is ready.
Uniforms and pass switches reach the GPU without recomposing the Board, so drive
motion with them rather than presenting items every frame where you can; each item
presented with a shadow, blur or color filter draws in its own offscreen pass.
`sprite(id)` runs once per sprite per frame, not per corner, so shared work such as
tracing a drop belongs in it; trace only as far as the sprite needs. A
shader that was running when the GPU reset is paused for the rest of the session
until it is restarted. Where shaders cannot run, a module's `draw()` is its
fallback: when shaders run, `draw()` is not called, and a shader that fails to
compile reports its error rather than falling back.

The web export draws shaders like the live Board. `cohub boards export` runs the
scripts of a Board in a headless Chrome (software WebGL when there is no GPU), and
draws Boards without scripts, shaders or 3D in Node; `--renderer gpu` always uses the
browser. It uses `COHUB_CHROME`, an installed Chrome, Chromium or Edge, or downloads
Chrome's headless shell once, the first time a Board needs it. The browser is shared
by consecutive commands and exits after a few idle minutes, so only the first pays for
starting it and compiling shaders; `COHUB_BOARD_BROWSER_DAEMON=0` starts one per
command. Videos stream raw frames to ffmpeg as they are drawn.
`cohub boards simulate <board>` runs a Board with scripts in that browser too,
compiles every shader the scripts declare before it runs the steps, and stops at once
with the errors, such as a pass that reads a uniform its shader does not declare. With
`-o` it draws what the simulated screen shows. Browser frames are capped at 16
megapixels; past it, scale goes down.
`cohub boards profile <board>` times a frame, what each shader owner adds to it, and
what each script's updates and draws cost in its worker over a second of frames, and
says what to change. It says whether the browser draws with software WebGL or a
GPU, measures each owner over `--rounds` (3) and reports the median and range, and
keeps within `--budget` (60 s): past it, it times fewer frames at a smaller size and
says which.

## Execution boundary and capabilities

Board modules execute in workers and can render Canvas or native scene items.
They have no DOM, browsing context or navigation API. `mount()` exports are rejected
in both browser and CLI, even if the module also exports `draw()`. Use Apps for
HTML/JavaScript content; Board does not execute arbitrary module code in an iframe.
The shared broker iframe executes only the host's fixed routing code.

Browser modules have no Space credentials. Live Boards may reach the network; exports
and simulations cannot, and `fetch()` there rejects saying so. The embedding host can provide typed application adapters through
`scriptCapabilities`:

```js
if (ctx.capabilities.has("example.lookup")) {
  const result = await ctx.capabilities.call("example.lookup", { query: "value" });
}
```

Unavailable calls reject. These are extension points, not built-in business
operations. Register listeners and frame callbacks through the context; subscriptions
return disposal functions, and `onDispose()` registers instance cleanup. An error
or timeout terminates the affected instance. Abrupt termination cannot guarantee
user cleanup callbacks.

## Export and reproducibility

Publishing a Board as an App captures script entries and their transitive relative
ESM dependencies, including literal dynamic imports and disabled attachments.
The published snapshot loads these immutable assets without accessing the source
Space. Publishing uses the runtime's module limits and import policy; unavailable
or invalid dependencies fail publication. Source changes between hashing and upload
also fail publication, so the captured graph matches the uploaded code.

Web and CLI exports run the same browser workers, native ESM modules, seed and fixed
time steps as the live Board. Sequential exports reuse instances; seeking backwards
or changing script configuration recreates the corresponding instance. Draw-only
modules sample time directly. Side-effecting host capabilities are unavailable.
Drawing modules export synchronous `draw()`; native scene output uses existing
renderers. Failures are reported instead of silently exporting an empty result.

A timed sample exports the initial state advanced to the requested time. An untimed
web export captures the stage's managed state and presentation effects. Module-local
variables cannot be serialized: keep restorable values in `ctx.state` and derive
the drawing and native scene from those values. While script code runs, `Math.random()`
draws from the same seeded sequence as `ctx.random()`. When an animation drives script
params, a timed sample replays them as they change along the way, so a counter or a
threshold crossed by a param fires in a single-frame export as it does in a video.
Only scripts stepping `onFrame()` need this; others draw from the params at the time.

The runtime and browser host expose snapshot/restore interfaces. `await stage.snapshotScripts()`
captures state on demand; frame messages do not stream complete state. Complete interaction
recording, shared simulation sessions and historical source pinning are separate
follow-up work. Source files are resolved from their current
Space contents. Export times are limited to ten minutes. Exports draw scripts at the
output's resolution, up to a 2048 px edge.

Scripts run only in the browser's sandbox, never in Node. A Board uses one opaque
sandboxed iframe hosting a pool of up to four workers shared by all its instances;
each instance imports its own copy of its modules, so module state stays isolated.
Instances on one worker share its global object, so the scripts of a Board form one
trust domain. Scope keeps scripts from stepping on each other by mistake; it is not a
security boundary between their authors, who can edit the Board anyway.
A worker that stops answering is replaced: the instance it was running fails and
the others on it start over. A Board runs at most 1000 instances. User
code never runs in the broker iframe. Offscreen Canvas content stops rasterizing;
behavior continues so visibility does not change simulation results. A script without
setup, `shader` or `bend` can only draw its own box, so it starts once that shows: live,
after the view in sight has drawn; in exports and profiles, once it enters the exported view.

## Test and simulate

`@neta-art/cohub/board/testing` runs a Board with the app's editor, input routing,
commit rules and script host, on a virtual clock. Scripts run in the page's sandboxed
workers, so the harness needs a browser once the Board has scripts:

```js
import { boardScriptFiles } from "@neta-art/cohub/board/render";
import { createBoardScriptHarness } from "@neta-art/cohub/board/testing";

const files = boardScriptFiles((path) => fetch(`/files/${path}`));
const harness = await createBoardScriptHarness({ document: board, scripts: { files, element: document.body }, mode: "play", viewport: { width: 390, height: 844 } });
harness.tool = "draw";
await harness.drag(circle, { pointerType: "pen" });
await harness.advance(500);
harness.document;          // commits applied, never saved
await harness.shown(2);    // the document and scripts as the screen shows them, to draw
harness.destroy();
```

`tap()` and `drag()` resolve to where the press landed (`down`: a script's hit region,
a selection `handle`, an `item`, or `empty` board) and what `taken` it: the script, or
what the editor did (`move`, `resize`, `rotate`, `select box`, `draw`, `pan`). Moving,
resizing and rotating save the authored item: what a script presents, such as a lift
on the selected card, never reaches the document or the undo history.
`board.emitFailures` holds rejected emits by sender, `board.logs` the scripts' console
lines, and `board.busy()` which scripts are still working.

The harness starts in `mode` `edit` (select tool), `play` (play tool) or `view`
(read-only) on a `viewport` (1280×800) fitted to the content, follows the camera
scripts direct, or holds `view`, and reports what is on screen in `board.view`.

`cohub boards simulate <board>` does the same against a Space Board without saving,
reports changes, script errors and, per step, `presses`, and draws the result with
`-o`: the whole Board or a region, or with `--camera` the screen, HUDs included
(`--no-screen` drops them); `--at` with `%d` or a video extension draws frames on the
simulated clock. `--mode`, `--viewport` and `--pointer` set the device, and the steps
file may set them as `"mode"`, `"viewport": "390x844"` and `"pointer"`. It warns about scripts whose `modes` leave the final mode out.
`{"move": [[x, y], …]}` hovers through points with no button held, for umbrellas,
lanterns and other effects that follow the pointer. A run longer than `--timeout`
(2 minutes) stops and names the scripts still running, their worker lane, and the last
event or call each got.

Boards with no enabled scripts skip the script runtime entirely. Native animation,
input and export do not prepare script effects. Attaching the first script starts
the host; disabling or removing the last one disposes it and its temporary output.
