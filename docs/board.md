# Board

A Board is one document with three collections: settings, items and animations.
Items can attach scripts for local interaction and procedural content; animations
drive properties by their JSON paths. See [Board scripts](board-scripts.md) for the
shared runtime used by native items and custom content.

```json
{
  "board": { "background": { "pattern": "dots" }, "grid": { "size": 24, "snap": true }, "enter": { "preset": "deal" } },
  "items": {
    "s3":   { "type": "frame", "position": { "x": 2160, "y": 0 }, "size": { "width": 960, "height": 540 }, "props": { "label": "Length contraction" } },
    "ship": { "type": "shape", "parent": "s3", "position": { "x": 120, "y": 240 }, "size": { "width": 192, "height": 48 }, "props": { "geometry": "rounded" }, "style": { "fill": "blue" } },
    "t3":   { "type": "text", "parent": "s3", "position": { "x": 72, "y": 60 }, "props": { "text": "Moving rulers get shorter", "fontSize": 40 } }
  },
  "animations": {
    "scene-3": {
      "duration": 7000,
      "tracks": {
        "ship-scale": { "target": "ship", "property": "scale", "keyframes": [{ "at": 1000, "value": 1 }, { "at": 6800, "value": { "x": 0.6, "y": 1 }, "ease": "ease-in-out" }] },
        "t3-reveal":  { "target": "t3", "property": "props.reveal", "keyframes": [{ "at": 0, "value": 0 }, { "at": 800, "value": 1 }] }
      }
    }
  }
}
```

## Items

Common fields: `type`, `parent`, `z`, `position`, `size`, `rotation` (degrees),
`scale`, `origin` (normalized transform origin, default center), `opacity`, `visible`,
`style`, `props`, `locked`, `metadata`, optional `script` (`src`, `params`, `targets`, `seed`, `enabled`, `modes`).

- `position` is relative to `parent`; a root item is in world space.
- Children inherit the parent's transform, opacity and visibility. Only `frame` items can be parents.
- `visible: false` hides an item and cannot be hit; key it on a timeline to show an item
  only during its clip (see [Clips](#clips)).
- Draw points and unbound arrow endpoints use item-local coordinates, transformed
  by the item's position and parent frame. Bound endpoints follow the referenced item.
  Shape paths are fitted to the shape's size.
- `z` orders siblings; a new item without `z` goes on top.
- `size` is authored for boxes (`frame`, `shape`, media, `task`, `session`, `effect`, `custom`)
  and derived for `text` (from `fontSize`, optional `props.width` wraps), `draw`
  (from points) and `arrow` (from endpoints).
- One unit is one CSS pixel at 100% zoom, and defaults share one reading scale: a
  slide is a 960×540 frame, media take a 480 long edge, cards keep their interface
  size, and text uses 56 / 40 / 24 / 16 for title, heading, body and caption.
  `boards schema` lists it under `scale`.
- `style`: `fill`, `fillOpacity`, `stroke`, `strokeWidth`, `dash`, `radius`, `trim`,
  and the effects below.
  A color is a palette token (`brand`, `neutral`, `blue`, …, follows the theme),
  any CSS color, or `{ "light": …, "dark": … }`.
- An image is drawn whole inside its box; `crop` picks the region to show, so a crop
  matching the box's aspect ratio fills it. A frame border follows `stroke`, `dash` and
  `trim`; without `stroke` it stays a quiet neutral outline.

| type | props |
|---|---|
| `frame` | `label`, `clip`, optional `decoration` (`frame` or `none`), optional `contentDecoration` (`card` or `none`) for the images and videos inside |
| `text` | `text`, `fontSize`, `fontWeight`, `font`, `align`, `lineHeight`, `width`, `reveal`, `revealBy` (`char` `word` `line`), `revealMotion` (`cut` `fade` `rise`) |
| `shape` | `geometry` (`rectangle` `rounded` `ellipse` `diamond` `triangle` `path`), `path`, `text`, `fontSize`, `align` |
| `draw` | `points` (`{x, y, p}` relative to `position`) |
| `arrow` | `start`, `end` (a point, or `{ "item": id, "anchor"?, "port"? }`), `route`, `bend`, `waypoints`, `arrowStart`, `arrowEnd`, `label`, `fontSize`, `relation` |
| `image` `video` `audio` `file` | `src` (public HTTP(S) URL or relative Space file path), `crop` (image: `{x, y, w, h}` as 0–1 fractions of the source), `snapshot` (cached media facts), `origin` (media: `{ taskRunId, artifactId }` of the run that produced it); image and video: `decoration` (`card` or `none`, see [Cards and bare media](#cards-and-bare-media)); video and audio: `time` (playback position in ms) and `volume` (0–1) |
| `task` | `taskRunId`, `snapshot` (server-maintained; see [Tasks on Boards](#tasks-on-boards)) |
| `session` | `sessionId`, `snapshot` (server-maintained; see [Sessions on Boards](#sessions-on-boards)) |
| `effect` | `kind` (`particles` `trail` `impact` `flash` `glow`) and its parameters; `shape` (`circle` `square` `star` `heart` `spark`) and `colors` for particles and impacts |
| `custom` | empty; the common `script` attachment supplies drawing or native scene content |
| `vendor.kind` | any; an extension type, namespaced like `acme.order` |

An extension type is stored as written. A client that registers it (see
`defineBoardItem` in the SDK) checks its props on edit and draws it; any other
client shows a placeholder that still moves and keeps every field. Give the item a
`preview` so other clients, exports and agents can show and name it as a card:

```json
{ "type": "acme.order", "props": { "orderId": "o-1" }, "preview": { "title": "Order o-1", "excerpt": "Two lamps", "cover": "https://cdn.example.com/o-1.webp", "src": "orders/o-1.json" } }
```

`props` belong to the type; `preview` is Cohub's (`boards schema extension`). Keep it
current from the client that owns the type; `cover` and `src` follow the media source rules.

`board.background` stacks a `color`, an `image` (`src`, `fit`, `opacity`) and a `pattern` (`none`, `dots` or `grid`) spaced by `board.grid.size` board units. A layer left out follows the viewer's theme, and a color or image hides the theme's own decoration. Patterns keep their size on screen and merge as the view zooms out; exports draw only the color and image. `board.grid.snap` snaps moved and resized items to the grid. The Appearance panel edits all of them. Use `cohub boards schema effect` to see which parameters apply to each effect kind.

Deleting an item that is still referenced fails and lists the references; `cascade`
also deletes children and the tracks that target it. Arrows bound to a deleted item
keep their place and fall back to a point. Media sources must be a public HTTP(S)
URL without credentials or a relative Space path.

### Effects

Any item takes `style.filter`, `style.shadow` and `style.blend`, and every number and
color in them animates by path (`style.filter.blur`, `style.shadow.color`, …):

```json
{"style":{"filter":{"saturate":0,"blur":2},"shadow":{"color":"blue","blur":24,"y":0,"opacity":0.8},"blend":"multiply"}}
```

- `filter`: `blur` (board units, as CSS `blur()`), `brightness`, `contrast`, `saturate`,
  `hue` (degrees), `grayscale`, `sepia`, `invert`, applied in that order.
- `shadow`: `color` (black), `opacity` (0.35), `blur` (16, as CSS `drop-shadow()`), `x`,
  `y` (8). It follows the visible shape; with no offset and a bright color it glows.
- `blend`: `normal`, `multiply`, `screen` or `add`.
- On a frame they apply to the frame and its contents as one layer.
- `board.atmosphere` adds `vignette` and `grain` (0–1) over the whole view.
- For anything else, `board.scripts` attaches modules to the Board itself; their
  `shader` passes draw over or under every item, such as rain that splashes on cards.
  See [Board scripts](board-scripts.md#script-the-whole-board).

Exports draw all of them. Low-end devices skip blur and shadows and keep the rest.

### Depth

Any item's `depth` takes it off the Board into perspective. It draws as a live
picture of itself, so text, media and script content stay current while it rises,
leans, turns and bends:

```json
{"depth":{"lift":80,"tilt":{"x":20,"y":-30},"spin":0,"bend":{"kind":"cloth","amount":0.4,"phase":1.2},"shade":0.5,"shadow":1,"back":"card-back"}}
```

- `lift`: height up off the Board in board units; a lifted item looks nearer and
  larger and casts a soft shadow on the Board (`shadow`, 0–1).
- `tilt`: degrees about the item's own axes through `origin`. `x` tips the top edge
  away, `y` the right edge; `180` turns it over. `spin` turns it within that leaned
  plane, after tilt; `rotation` still turns it on the Board.
- `bend`: `wave` ripples like a flag held at its left edge, `cloth` drapes and
  flutters around the origin, `curl` turns it like a page from its right edge, and
  `custom` runs the bend GLSL its own script module exports (see
  [Board scripts](board-scripts.md#bend-in-depth)). `amount` 0 is flat; `phase`
  moves a wave or cloth along, one cycle every 2π.
- `shade` (0–1) darkens the surface as it turns from the light.
- `back`: an item drawn on the back face once the item turns over, read correctly
  after a turn about the vertical axis (`tilt.y`). Without it the back shows the
  front, dimmed. Keep the back item anywhere on the Board, such as beside the deck.

Perspective follows a map's camera: the eye looks at the middle of the view from 1.5
view heights away, so lifting reads the same on every screen and at every zoom, and
items lean away from the middle as they rise. It looks straight down until the camera
tips toward the horizon (see [Pitch and bearing](#pitch-and-bearing)). Lifted items draw above
every flat item and hide each other by distance. A frame carries its children, shown
within its box; depth inside a lifted frame stays part of its picture. At rest (`lift` 0, no tilt, spin or
bend) an item draws flat as usual and costs nothing extra.

Every number and `tilt` animates by path (`depth.lift`, `depth.tilt`,
`depth.bend.phase`), and `cohub boards preset` writes `flip`, `lift`, `land`,
`toss`, `sway`, `wave` and `curl`. Scripts present depth like any other field. The
pointer acts on what it touches in the lifted picture: clicks, script hit regions and
drags reach the item under it. Lifted items move, but resize and turn once they lie
flat again, and arrows connect to them while flat.

A 3D model file with `props.model.display: "object"` leaves its card and stands on the
Board itself, lit, with a contact shadow, and drawn among lifted items so each hides
the other by distance. All object models share one lit scene with the lifted items, so
characters and cards stand together. Looking straight down, it leans back toward the
eye so it shows its cover view (`props.model.view`), fitted to the item's box in its
resting pose. As the camera pitches it stands up, upright once the pitch reaches 90°
minus `view.pitch`, so a low camera sees characters standing in the scene; `view.pitch`
90 keeps it upright. `rotation` and `view.yaw` turn it about its own vertical axis, and
`depth` lifts and tips it like any item, and it fades with its opacity.

Until its model loads, it stands in its box as a soft silhouette with a gently sweeping
light (still under reduced motion), or as its recorded cover when it has one, over its
contact shadow, and stays selectable while editing; the model then fades in over 200 ms.
Items that show the same file (`src` and `mtimeMs`) download and parse it once and
each keep their own pose and clip. Up to three load at a time, nearest the middle of
the view first.

### Attach to an item or a model's node

`attach` makes an item follow another instead of sitting in a frame: its `position`
becomes an offset from the target's origin, so it moves wherever the target goes.
Name a `node` of a 3D model object and it rides that node in 3D as the model moves and
animates, such as a glow on a hand or a tag over a head:

```json
{"type":"effect","position":{"x":-36,"y":-36},"size":{"width":72,"height":72},"attach":{"item":"fox","node":"b_Head_05"},"depth":{"lift":40},"props":{"kind":"glow"}}
```

The item's origin sits on the node, and `depth.lift` raises it from there; it draws as
a lifted item, so the model never hides it by accident. Loaded models record their named
nodes in `props.snapshot.nodes`, and `boards apply` and `create` read them from glTF files
in the sandbox. Until the model loads, and in Node exports, the item waits at the
target's origin. An attached item has no `parent`, attaches to an item that is not
attached itself, and goes free where it stands when the target is deleted or copied
without it. `cohub boards examples arena` puts a glow on the fox's head.

### Models in motion

A model plays its clips by the same rule wherever it appears, as an object, in a
running card and in exports:

```json
{"props":{"model":{"display":"object","animation":"Run","fade":250,"loop":true}},"autoplay":true}
```

- `animation` picks the clip, the model's first without it. Changing it crossfades
  from the clip that was playing over `fade` milliseconds (250 by default; 0 cuts).
- With `autoplay`, the clip plays on the Board clock: the first from time 0, a later
  one from when it is chosen. `loop: false` plays it once and holds its last pose.
- `time` places the clip at a moment in milliseconds instead, for a timeline track
  (`props.model.time`, like a video's `props.time`) or a script to drive frame by
  frame. It plays without `autoplay`.

A script presents these like any field, so switching from `Walk` to `Run` as a
character speeds up is one `present()`; `cohub boards examples arena` steers a fox
that way and points the camera at it (see [Board scripts](board-scripts.md#direct-the-camera)).
Once a model has loaded, the app records its clips in `props.snapshot.clips` (`name`
and `durationMs`), and `cohub boards apply` and `create` read them from glTF files in
the sandbox, so scripts and agents know a clip's length before it plays.

Exports draw models as the Board shows them, in a local browser (see [Export](#export)):
object models in their pose at that moment, and model cards as their stills. A frame
sequence carries each model's playback from frame to frame, so crossfades and clips
chosen along the way export as they played; a single frame shows the clip at that time
on the Board clock. Use `time` where an export must match the timeline to the frame.

| Budget | Desktop | Low-end and mobile |
|---|---|---|
| Model file, with buffers and textures | 128 MB | 32 MB |
| Card stills drawn without opening | 64 MB | 16 MB |
| Clips recorded per model | 64 | 64 |
| Nodes recorded per model | 256 | 256 |

The web app loads PixiJS 3D only once something leaves the plane. Exports draw depth
in WebGL, like shaders (see [Export](#export)); a whole-board export frames lifted
items where they appear. `cohub boards preset flip` turns a card over to its back;
`cohub boards schema depth` lists every field.

### Media sources

Prefer an existing stable URL when adding media, including generation results:

```json
{ "items": { "cover": { "type": "image", "props": { "src": "https://cdn.example.com/cover.webp" } } } }
```

The same patch works through the API, SDK and `cohub boards apply`. For a URL
without an extension, set the item `type` explicitly. Optional `snapshot` facts
(title, MIME type, natural dimensions and duration) give an immediate preview.

Media without a recorded natural size take it once it is known, by one rule: the
size is recorded and the box takes the media's aspect ratio, keeping its long edge;
media stay centered and task cards keep their top-left corner. `cohub boards apply`
and `create` size the image and video items they create before writing, finished
tasks size their cards in the same write, and the app adopts what it learns while
showing a Board. `boards export` and `inspect` render with the same rule. Sizes come
from local files inside a sandbox and from Cohub's media hosts; the SDK exposes the
rule as `settleBoardMediaSizes`. Write `naturalWidth` and `naturalHeight` yourself to
keep a box exactly as written.
The Web editor supports pasting media URLs, dropping links, and **Add from link**
on desktop and mobile. Task cards offer **Add results to board**, which lays out
their media results as items that keep their URLs.

A `file` item whose source is a 3D model (`.glb`, `.gltf` or `.stl`) shows a still
of the model, drawn in the canvas with PixiJS 3D. Its corner key, double-click or
Enter enters the card: drag to turn the model, Shift+drag or two fingers to pan,
scroll or pinch to zoom, arrow keys to turn, `+` and `-` to zoom, double-click or `0`
to return to the cover view, and `Escape` or a click elsewhere to leave, as the model
eases back to its still. A card too small to turn first zooms into view. A model with
`autoplay` plays its clip in place, as [Models in motion](#models-in-motion) describes.
`props.model.view` (yaw and pitch in
degrees, zoom 1 fits the model) sets the still's camera; **Use this view as cover**
writes the entered card's current view there. glTF buffers and textures resolve next
to the model, and Draco and meshopt compression decode as they load. The Web editor
renders stills only for cards on screen, one at a time, and leaves models above 64 MB
(16 MB on mobile) for the user to open. Exports in a browser draw the still; Node
exports draw the model's cover, or a placeholder without one.

An editor records each still it draws as the item's cover: the image is stored once per
model file and look (source, display, view and clip) among the signed-in user's
previews, and its URL goes into `props.snapshot.coverUrl`. Every client, signed in or
not, then shows the cover without downloading the model, until the look or the file
changes and an editor draws it again. An object model's cover is drawn in the object's
lighting by the editor that loads it, for viewers to show while the model loads. A
cover poses the item's clip, or the model's first, at its first frame. A glTF with
separate buffer or texture files gets no cover.

A URL loads directly, without importing it into the Space. A Space path retains
live file updates and resolves through the Space file API. Existing paths are not
rewritten; temporary signed download URLs must not replace persistent paths.
Query parameters are part of the source and are retained.

Remote images and video thumbnails must support anonymous CORS for canvas
rendering and export. A load failure preserves the source and cached facts; use
**Open source** to inspect it. CLI image and audio downloads validate public DNS
addresses and redirects and enforce transfer limits. Existing export format
limitations still apply (including video-frame support).

Publishing captures Space file dependencies and lists remote references in
`externalUrls` in the artifact manifest. Dependencies are media sources, extension
`preview` covers and sources, script modules, and the files a model loads beside
itself: glTF buffers and images. Remote media remains live and can change
or disappear; it is not an immutable captured asset. A published Board never
needs access to the original Space to resolve a URL. Automatic remote capture
and proxying are not part of this behavior. A `.board` file card is a link, not
a dependency: publishing records the public App that publishes the same path in
the Board's Space at that moment, if any, and never uploads the link file.

A published Board browses like the editor without writing: pan, zoom, scripts,
animations and their playback bar, media and models in place, App cards, export, and a
menu to open, copy, focus or link. Files open as captured, `.board` cards open
the App publishing that Board, and task cards open their featured result. Each viewer's view is remembered on their device. A URL
fragment opens it at an item, a view or a moment of an animation:
`#focus=<itemId>`, `#view=<x>,<y>,<zoom>` (the world point at the center) or
`#play=<animationId>&t=<ms>`; **Copy link to this view** writes one. Without a fragment, a
Board whose one top-level `manual` animation directs the camera opens in the player, on
its first frame with a play button.

### Tasks on Boards

A `task` item shows one run. Writers send only `props.taskRunId`; the server
reads the run and writes `props.snapshot` (status, prompt, failure reason,
start time and up to six results). A snapshot written by a client never wins
over the run, so history restores, pastes and duplicates cannot roll a task
back. A Board shows runs of any Space, and the snapshot names the run's
`spaceId`. Writing a run the author cannot view fails with `TASK_FORBIDDEN`;
placing a run shares its card, kept current, with the Board's readers, while
opening the run still takes access to its Space. Cards copied without a viewer,
as forks restore them, keep the snapshot they were copied with.

```sh
cohub generate "a calm lake at sunrise" -m <model> --async --json \
  | jq '{items:{hero:{type:"task",position:{x:80,y:80},size:{width:480,height:270},props:{taskRunId:.taskRunId}}}}' \
  | cohub boards apply plan.board -i -
```

When a run finishes, the worker writes its final snapshot onto every Board that
shows it, one version per Board, attributed to the task
(`source.via = "task"`). Items deleted meanwhile stay deleted. When the first
result is a sized image or video, the card takes its aspect ratio and keeps its
long edge, top-left corner in place; nearby content may be overlapped. Clients
draw "queued", "generating" and the elapsed time from realtime task events
without writing the document.

Results laid out from a card become ordinary media items that keep an
`origin` back to the run. The task detail lists the Boards that show a run.

### Sessions on Boards

A `session` item shows one chat. Writers send only `props.sessionId`; the server
reads the Session and writes `props.snapshot`: its title, latest message as plain
text, source, last activity, and whether the last run failed or was lost. As with
tasks, a snapshot written by a client never wins over the Session, and it names
the Session's `spaceId`: a Board shows chats of any Space. Putting a Session the
author cannot view on a Board fails with `SESSION_FORBIDDEN`. A Session with its own
access policy may be hidden from the Board's readers, so its snapshot keeps only the
title, source and status.

```sh
jq -n --arg id "$COHUB_SESSION_ID" '{items:{chat:{type:"session",position:{x:80,y:80},props:{sessionId:$id}}}}' \
  | cohub boards apply plan.board -i -
```

Snapshots follow the Session lazily: changes gather for two minutes, then the
worker rewrites only the cards that are out of date, one version per Board,
attributed to the Session (`source.via = "session"`). Viewers in its Space do not
wait for it: their cards show the running state, latest message and unread dot
live from the same data as the Chats list, without writing the document.

In the web app, drag a chat from the sidebar onto a Board. Its card opens the
chat beside the Board, replies in place (a reply to a running chat queues, as in
the composer), stops a run, and selects what the chat changed on this Board.

### Plain containers

Use `props.decoration: "none"` on a frame to hide its title, border and background.
One position, scale or rotation track on the frame then moves its children together.
The frame remains selectable; clipping is independent of decoration. Set `clip: false`
when children may extend outside it. The web selection toolbar can toggle its appearance.

```json
{"items":{"train":{"type":"frame","props":{"decoration":"none","clip":false},"position":{"x":100,"y":200},"size":{"width":400,"height":180}},"body":{"type":"shape","parent":"train","size":{"width":400,"height":180}}}}
```

### Cards and bare media

Images and videos show as works by default: a card in the viewer's theme (the pixel
themes print an image on a photo card unless its edges are transparent, and run videos
on film). `props.decoration: "none"` draws only the picture instead, with its
transparency and no card, tag or play key, for scenery, sprites and other parts of a
scene or game; until it loads it keeps its place as a quiet box, also zoomed out, and
shows a cross once loading fails. Bare videos play with `autoplay` or `props.time`. A frame's `contentDecoration` sets the default for
the images and videos inside; an item's own `decoration` wins, then the nearest frame.
A script's temporary items are bare unless they say otherwise. Lock scenery that
viewers should not pick or open (`locked: true`).

```json
{"items":{"stage":{"type":"frame","props":{"label":"Play","contentDecoration":"none"},"size":{"width":960,"height":540}},"hall":{"type":"image","parent":"stage","locked":true,"props":{"src":"art/hall.webp"},"size":{"width":960,"height":540}}}}
```

Exports draw cards in the chosen `--theme`; `--theme neta-pixel` shows the photo cards.

### Frames as pages

Top-level frames are the Board's pages. A plain container is a page too when it has a
`label`, named in the navigator and invisible on the canvas; an unnamed one is seen
through, so the frames inside it count. Frames nested in pages do not. Their
placement is their order: rows top to
bottom, each left to right, where a frame joins a row it overlaps by half the shorter
height. Nothing is stored for it, so moving a frame reorders the pages.

- **Frame view.** `N` and `Shift+N` step to the next and previous frame, from the one
  nearest the view; selecting a frame and focusing it (`Shift+2`) or double-clicking a
  read-only Board inside one also shows it. The arrow keys move in that direction when
  nothing is selected: left and right stay within a row and continue in reading order
  past its end; up and down reach the nearest frame above or below. A small navigator
  steps, maps every frame and closes; panning, zooming or `Escape` leave frame view.
- **Swipes.** On a read-only Board, a finger swipe in frame view moves to the frame
  in that direction, or settles back when short. Editable Boards keep touch panning.
- **Present.** Every other control hides, the frame fills the screen and everything
  around it is covered. A click, `Space` or `PageDown` moves on; a tap on the left third
  of a touch screen, `Shift+Space` or `PageUp` goes back; `Home` and `End` jump to the
  ends; swipes and arrows move by direction. Each frame cuts in, one at a time.
  `Escape` returns to the view before presenting.
- **Links.** `#focus=<frame>` opens framed, and `&present` presents from it (or from
  the first frame).

`cohub boards frames` lists the order and where each arrow leads. The SDK exposes the
order as `boardFrameRegions(scene)`, and `boardReadingOrder`, `boardRegionNeighbor` and
`boardRegionStep` for regions of any kind.

## Animations

An animation is a timeline: `duration`, `play` (`manual`, `auto`, `always`),
`delay`, `loop`, `end` (`hold`, `reset`), `markers`, `tracks`. A new animation
written without `duration` lasts until its last keyframe.

A track drives one property of one target:

- `target`: an item id, `camera`, a Board script id, or another animation id.
- `property`: the JSON path in the target (`position`, `position.x`, `opacity`,
  `style.fill`, `props.text`, …). Camera: `focus` (item id or rect), `zoom`, `center`,
  `shake`, `pitch`, `bearing`.
  Animation: `time` (nesting, speed, reverse and hold are all time remapping).
  Board script: `params.<name>`; numbers blend, colors mix and other values step.
- `keyframes`: `{ at, value, ease? }`. Easing defaults to linear; the destination
  keyframe's CSS easing controls the incoming segment. Before the first keyframe
  and after the last, the property holds its boundary value.
- `composite`: `replace` (default) or `add`. Adds sum positions and rotations and
  multiply scale and opacity. When several `replace` tracks drive the same property
  at once, the one that started later wins, then the lexicographically larger track ID.
  Before any start, the nearest upcoming track wins. Track keys have their own namespace:
  `camera` is a valid key, while `target: "camera"` addresses the animation camera.
- `interpolation`: `auto` (numbers, vectors and colors blend; text, booleans and
  ids step), `step`, or `spline` for smooth position paths; `orient` turns the item
  along the path.

A marker with `pause: true` stops playback there until `next`. The player's **Next marker**
plays on from a pause, and otherwise goes to the next one. While an animation with pause
markers is open in the player, its shot sits above the playback bar, so nothing in it is
covered; a shot with `pitch` or `bearing` keeps the whole screen. Writes never interrupt a
shared playback: edits to the playing animation, its tracks included, show as it runs, and
only deleting the animation ends it. Viewers load the images and videos of the next 3
seconds of a shared playback, past a pause marker it holds at, at the size they grow to,
so items fade or grow in already loaded, and the next few sounds wherever they fall, so a
seek or `next` that lands on one still plays it from its first word. With `--preroll`,
`boards play` and `boards seek` hold the first frame on every screen until all that
watch have loaded it, at most 5 s or the time given, then start everyone together.
`boards viewers` lists the screens on the Board: whether each has loaded what it shows
and the next second of sound, follows the camera, is muted or hidden, and how much of a
voice's start it lost to loading.

A play or read-only view that just opened holds `auto` animations and Board scripts at
their start until the model objects in view have loaded, at most 1.5 s, so the first
screen does not start without them. Editing never waits, and a shared playback keeps to
its own clock.

Camera tracks frame their animation's `viewport` (`{ width, height }` in pixels; else
the nearest nesting animation's, else 1600×900): `zoom` is pixels per board unit on that screen. Every screen
and every `--camera` export shows the same framing, scaled to fit and centered, so a
window of another shape sees more around it rather than less of it.

A `focus` track holds its current target until the next focus keyframe.

### Pitch and bearing

`pitch` tips the camera from looking straight down toward the horizon, 0 to 60
degrees, and `bearing` turns the view clockwise like a map's (90 puts the Board's +x at
the top). Both turn about the middle of the view, which keeps its zoom, so `focus`,
`center` and `zoom` frame a shot as they do level and the angles then lean into it. A
keyframed `bearing` blends as a number, so 350 to 370 turns 20 degrees.

A tipped camera shows the Board as ground in perspective, with lifted items and model
objects standing on it; at 60 degrees the top of the view still looks down at the Board,
so no horizon shows. Screen layers from scripts stay on the screen, anchored ones over
their item. Viewers pan and zoom across the ground, still tipped, until **Back to the
camera** or the next playback, whoever starts it. The camera tips and turns in play,
read-only views and `--camera` exports; choosing an editing tool levels it first, so every
editing tool works on the flat Board. `#view=<x>,<y>,<zoom>,<pitch>,<bearing>`
opens a link at an angle.

Use `boards schema track`, `boards schema animation` and `boards schema effect`
for field definitions and behavior.

### Edit in the web app

**Animation** (⇧A) docks a timeline under the Board, and a faint outline marks the
canvas while it is open. When the animation has camera tracks, its shot at the playhead
is framed on the Board and everything around it dimmed, and stays on that area of the
Board as you pan and zoom away from it. Rows group tracks by item, with the camera and nested
animations first; selected items also list position, rotation, scale and opacity.
◇ beside a property keys its shown value at the playhead, and moving an item while
its property is animated keys the change. **Auto key** keys every change instead.
Keyframes drag in time and snap to the playhead, markers and other keyframes (hold
Alt to skip snapping); drag across lanes to select several, and ⌘C/⌘V copies them to
the playhead. Selecting a keyframe edits its time, value and track interpolation;
selecting the segment between two keyframes edits its easing, including a
`cubic-bezier` curve. Double-click the ruler to add a marker. Animation settings set
the name, duration, delay, play mode, loop, end and camera viewport, and **Key current view** records
the camera. Viewers get a playback bar instead of the timeline: it hides while playing,
Space plays and pauses, ←/→ skip 5 seconds and M toggles sound. Moving the view hands
the camera to the viewer from the shot on screen until **Back to the camera**, which
also appears for a playback someone else started, or until the next playback.

### Clips

A clip is any target on a timeline for a span: an item, a frame with its children, or a
nested animation. Its span is a `visible` step track (`false` before, `true` from its
start, `false` from its end); a video, audio or animation also gets a play track
(`props.time` or `time`) whose slope is its speed. Nothing else is special: transitions
are `opacity` or `style.filter` tracks, titles are text items, fades are `props.volume`
tracks, and layering is `z`. A video or audio plays, and sounds, while it is shown and its
time moves forward between 0.25× and 4×; elsewhere it holds the frame at its time.

```sh
cohub boards place cut.board --animation cut --targets intro,talk,outro \
  | cohub boards apply cut.board -i -
cohub boards place cut.board --animation cut --targets music --duration 30s --from 12s
```

`place` prints a patch: targets go end to end from `--at` (`--together` starts them all
there), media play from `--from` at `--rate`, and a target already on the timeline moves.
It reads the length of Space media when the Board does not know it; otherwise pass
`--duration`. Exports draw each video's frame at its time and mix the sound of every
playing clip with its speed and volume, held under −1 dB where there are several; both
need ffmpeg.

In the web app, with the timeline open, each clip is a bar on its item's row. Drag
selected items from the canvas, or files and generation results from elsewhere, onto
the timeline to place them where they land; hold Shift to start a selection together,
and new items land on the canvas where the timeline shows something then. **Add to
timeline** places the selection at the playhead. Drag a bar to move its clip, its edges
to trim it (media keep their speed, so the in or out point moves), press S to split it
at the playhead into a copy for the part after, and Delete to take it off the timeline.
Shift-drag the ruler to select a range; Delete removes that time and closes the gap, and
**More** inserts time. Hidden items stay faintly visible while selected, so they can
be edited at any playhead. Video and audio play on the canvas; when a browser holds
back sound, **Turn on sound** lets it play.

A frame makes a good screen: put the media in it, and **Fill frame** in the context menu
scales selected items inside a frame to cover it, keeping their aspect. To export, pick
the animation and **MP4** in the export dialog: the Space's sandbox runs `cohub boards
export` for the whole animation at 25 fps and saves the video next to the Board, while a
pill on the Board shows its progress and opens the result. It needs permission to run
commands in the Space. MP4 exports pad an odd width or height by a pixel.

### Compose chapters

Write each chapter's keyframes relative to its own start, then compile a sequence:

```json
{"chapters":[{"animation":"intro","frame":"cover","label":"Introduction","pause":true},{"animation":"experiment","frame":"lab","label":"Experiment","gap":300,"pause":true}]}
```

```sh
cohub boards sequence lesson.board --animation lecture -i boards/chapters.json > boards/lecture-patch.json
cohub boards apply lesson.board -i boards/lecture-patch.json --dry-run
cohub boards apply lesson.board -i boards/lecture-patch.json --base-version 12
```

`sequence` prints a patch without writing. It offsets source keyframes into an ordinary
parent timeline; source animations remain unchanged. Keep the chapter description and
recompile after changing durations or order. Recompiling the same parent removes stale
generated tracks.

- Each chapter must be a distinct manual animation without nested time tracks.
- Chapters cannot share an additive track's target property, including vector/component
  overlaps. Use distinct items or combine those tracks first.
- Optional, distinct frames control chapter visibility and supply the starting camera
  focus. Chapter camera tracks are retained and override that fallback when they start;
  without a frame, the helper does not infer chapter membership.
- Child markers are promoted. End pauses retain the outgoing chapter, with a 1 ms
  boundary before the next chapter.

The animation menu offers **Combine chapters**, ordering, frame selection and pauses.
Labeled markers provide local chapter navigation without seeking shared playback.
The SDK exposes `boardSequence` and `boardSequencePatch` for the same compilation.

### Sample paths

```json
{"points":[{"x":0,"y":0},{"x":100,"y":0},{"x":100,"y":300}],"duration":2000,"samples":64,"orient":true}
```

```sh
cohub boards path ship -i boards/path.json > boards/path-track.json
```

`boardPathTrack` / `boards path` returns a standard position track sampled by polyline
distance. Original vertices are retained so interpolation does not cut corners.
It creates no live dependency on another item. Use scripts for procedural
meshes, physics and specialized drawings.

## Home and links

A Board is addressed by its id alone (`/api/boards/:boardId`). The Space that
created it is its home: its relative file paths and script modules resolve there,
new generations land there by default, and its members can view and edit it. A
`.board` file is a link holding the id, so any Space can link the same Board;
copying the file links it again, and deleting it leaves the Board in place. A link
grants no access. Reads report the home as `spaceId`. A file card on a Board opens
its file in the Board's home, so a `.board` card opens its Board there, never its
JSON.

## Reading

`get` reads the whole Board, or the part `only`, `items`, `animations`, `rect`,
`within` or `limit` names. A copy cached at a version passes `since` and gets the
Board's metadata with `changes`, every write after that version oldest first, to
apply in order with `applyBoardDelta`; `[]` when nothing changed. When the changes
are unavailable or too many, the read returns the whole Board without `changes`.
`board.sync(cached)` in the SDK does this in one call.

## Writing

`apply` is the only write. It takes a JSON Merge Patch of the document: fields you
write merge, `null` deletes, anything unmentioned stays. `replace` makes the
document equal to the input. Each apply is one transaction holding the before and
after state of every entity it changed, so history can be replayed and restored.
It also keeps the patch as it was reported — `replace` and `cascade` recorded as
`$replace` and `$cascade`, since they are directives rather than document values —
and a write that changed nothing records that patch alone. Versions are ordered
but not contiguous. Without `baseVersion` concurrent writers merge
field by field; with it a stale write fails.

`boards diff <board> --from <v> [--to <v>]` lists, element by element, what was added,
removed or changed between two versions, field by field, and who wrote them; `--json`
gives the same as data. It replays history from the current document, so it reaches as
far back as history does. Before rewriting a Board with `apply --replace`, diff from the
version you read: anything others did since, such as cards moved by someone playing on
the web, would otherwise be overwritten. The SDK's `board.diff(from, to?)` returns it, and
`diffBoardVersions(before, after)` compares two documents the same way.

## Export

Use `--frame`, `--items` or `--rect` for a fixed region, `--camera` for the animation's
view at a specified time, or `--view x,y,zoom[,pitch,bearing]` for a fixed camera centered
on x,y, with zoom, pitch and bearing as a camera track sets them; `--view` needs no
animation and changes nothing in the document. `--frame` exports the frame as a page: its children, its own
fill and the shaders of its script, without its outline and label:

```sh
cohub boards export lesson.board --frame lab -o lab.png
cohub boards export lesson.board --animation lecture --at 10s --camera --size 1600x900 -o preview.png
cohub boards export lesson.board --animation lecture --at 1s,5s,9s --camera -o /tmp/preview-%d.png
cohub boards export lesson.board --animation lecture --at 0:30s:100ms --camera -o lesson.mp4
cohub boards export map.board --view 1300,3400,0.7,35 -o tower.png
cohub boards export lesson.board --animation lecture --at 0:20s:2s --camera --sheet -o sheet.png
```

`--sheet` draws up to 64 `--at` moments in one image, each under its time. `--patch` (also
on `simulate` and `inspect`) takes the same patch as `apply`, as JSON, a file or `-`, and
works on the Board as if it were applied, without writing a version, so two looks can be
compared before anyone else sees either.

`--theme` picks any built-in Cohub theme (`dark`, `light`, `solarized-dark`,
`solarized-light`, `neta-pixel`, `neta-pixel-dark`, `riot`), with its colors and
card style; exports use the app's fonts. Previews are drawn as the app shows them,
including video covers: Cohub-hosted media (OSS and Cloudflare R2) provide resized images
and video first frames, so only what the export needs is downloaded and decoded. The web
Board uses the same frames; videos elsewhere decode in the page there, and are drawn
without a cover in Node exports. Previews beyond the image memory budget (`--image-memory`) are drawn as
placeholders, with a warning.

Exports draw in Node unless the Board has scripts, an item leaves the plane with
`depth`, a 3D model shows, or the camera tips or turns; then `--renderer auto` (the
default) renders every frame in a headless Chrome, where scripts run as in the web app,
with software WebGL where there is no GPU. It uses `COHUB_CHROME`, an installed Chrome,
Chromium or Edge, or downloads Chrome's headless shell once, the first time a Board
needs it. Consecutive commands share that browser, which exits after a few idle minutes
(`COHUB_BOARD_BROWSER_DAEMON=0` starts one per command). `--renderer canvas` stays in
Node and refuses Boards with scripts; `--renderer gpu` always uses the browser. Videos
stream raw frames to ffmpeg as they are drawn, and frames without shaders or 3D draw
with Canvas 2D, several times faster than software WebGL. A browser frame is at most 16 megapixels; past
it, scale goes down with a warning, since software WebGL holds every pass of a frame in
memory. `--async` runs the export as a Task in the
Space's sandbox and returns its id at once; paths are then Space paths.

A `--camera` export follows the camera scripts direct with `present("camera", …)` over
the animation camera, as viewers do in play. Scripts see what is exported as their view: the camera for `--camera`, otherwise the
fixed region at the output's pixels, delivered as `viewchange` like on a screen. Their
screen layers (HUDs, buttons) are left out unless `--screen`; their shot scenes
(captions, credits) are part of the picture in every camera export. A
shader a script declares that the image does not show is named in the warnings with the
reason: hidden, clipped by a frame, every pass switched off, or a failed compile; one
outside the area is not reported.

`--inputs` replays a recording of browser input, or runs a `cohub boards simulate` steps
file: the export then simulates the steps (taps, keys, drags, tools, peers, broadcasts,
input) in the file's `mode`, `viewport` and `pointer`, draws the `--at` times of the
simulated clock (the end of the steps without `--at`), and `--camera` draws that screen.
`simulate -o` draws the same way, with screen layers unless `--no-screen`. A frame that runs longer than `--timeout` (2 minutes) fails and names
the scripts still running, the worker lane each is on, and the last event or call it got.

Camera and fixed region options are mutually exclusive. `--size` sets camera output
pixels, the animation's `viewport` (a simulation's viewport) by default, and never sizes frames; `--scale` applies to fixed regions. In the web export
dialog, choose an animation and time, then **Follow camera**. Export does not change
shared playback.

Trails reconstruct recent target positions when seeking or exporting directly at a time.
`follow` applies to trails only; use a shared parent frame to move a particle emitter
with another item.

Image sequences are written one frame at a time. Video export checks ffmpeg first,
uses one document snapshot, stores frames on temporary disk, and publishes the encoded
result after success. Ctrl+C cancels work. Replacing an existing output requires
`--force`. Frame rate is inferred from the range step; an explicit `--fps` must agree,
and video times must be evenly spaced.

A whole-board or `--items` export frames lifted items where they appear; a sequence
keeps its first frame's area, so give `--rect` or `--camera` when items lift later.
Without WebGL, lifted items draw flat, model objects as their cards and a tipped or turned camera level, with a warning.
`renderBoardExport` draws depth when given `depth`, a stage from
`loadBoardDepthEngine().createBoardDepthStage(renderer)` that frames can share, and
model objects when also given `models`, from `loadBoardObjectModels(items, source,
options)`, which loads each file once for the items that share it; keep both across the
frames of a sequence so each model keeps its playback.

For batch rendering, reuse `createBoardRenderSampler(document, animation, theme)` from
`@neta-art/cohub/board/render` with `exportBoardImageBytes` or `renderBoardExport`;
`boardRenderTheme(id)` gives a built-in theme to spread into both.
It resolves theme tokens and CSS alpha consistently with rendering. Use
`createBoardAnimationSampler` for geometry sampling or with an explicit color resolver.
Caches are bounded and scoped to the document snapshot.

The CLI's `runBoardExport` accepts an asynchronous `onFrame(frame, index)` consumer
with backpressure, `signal` and `onProgress`. Contact sheets, reports and encoders can
consume frames without adding layout policies to the renderer. Images are selected
for the current viewport; sequence export releases textures that leave it.

## Inspect and measure

```sh
cohub boards inspect lesson.board --animation lecture
cohub boards inspect lesson.board --animation lecture --at 1s,5s,9s --json
cohub boards inspect lesson.board --items title,formula --json
```

With `--animation` and no `--at`, `inspect` plays the whole animation at 30 fps without
drawing it and lists what a viewer would notice, each finding once with the time it lasts:

| Finding | Meaning |
|---|---|
| `text-cropped` | Text rests across the edge of the camera's shot for half a second or more |
| `track-takeover` | A `replace` track starts at another value than the track before it left |
| `jump` | An item crosses a quarter of the shot in one frame |
| `loop-seam` | A looping animation does not end where it starts |
| `flash-rate` | A large area flashes more than three times a second |
| `text-overlap`, `text-clipped` | Text at rest covers other text or is cut off by its frame |
| `contrast-low` | Text under 3:1 against the solid color behind it, in the dark or light theme |

Steps, `visible` switches, two keyframes less than a frame apart and camera cuts are taken
as meant. `--from` and `--to` check a part, `--items` some items, and `--json` gives the
same as data, up to 64 findings. Findings are hints and never block anything. What scripts
and shaders draw or move is not checked, nor is text over pictures for contrast; use
`simulate` and exports there. The SDK exposes it as `checkBoardTimeline`.

With `--at`, or without `--animation`, it measures instead.
Results include `mode` (`static` or `animation`) and the sampled times. Without
`--animation`, inspection uses the static document, not playback. Each item's
`bounds` is its world-space frame (`x/y` at the top left, independent of text
alignment); `worldBounds` is its axis-aligned box including rotation, and `opacity`
includes parents. `--items` filters measurements and relevant diagnostics. An item
off the plane, or inside a lifted frame, adds `depth`: the lifted `root`, the face that
shows (`front` or `back`), the apparent `scale` of its origin and `seenBounds`, the
area of the Board it covers as seen, measured on a `--view` screen (1600x900) looking
straight at its root.

The SDK's `inspectBoardItems` returns these measurements; `measureBoardText` uses
the rendering font stack and layout rules. `inspectBoardScene` reports possible
clipped or overlapping text, unavailable glyphs and unused `follow` parameters.
Checks have work/output limits; hints are advisory and never block saving. They
exclude camera cropping and content painted inside scripts. Font availability
affects measurements and glyph coverage; review exported images as well.
