# Space appearance

Merge only the requested branch of `.cohub/space.json`.

## New Chat

```json
{"ui":{"newChat":{"background":{"type":"html","url":"welcome.html"}}}}
```

Visible to all members until the first message. Changes apply live. Set `enabled: false` on the background to pause it without losing settings.

- `image` / `video`: use an HTTPS URL. Set `fit` (`cover`, `contain`, `fill`), `position` (default `center`) and `opacity` (0–1) as needed.
- `board`: set `url` to a Space path, e.g. `welcome.board#focus=intro`. The Board stays editable. Use `cohub-board` to author it.
- `html`: Space path or trusted HTTPS URL. For a quiet background, `welcome.html` can be as small as:

```html
<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html { background: radial-gradient(ellipse at 15% 0%, #8870ff38, transparent 65%); }
</style>
```

Keep the composer clear on narrow screens and respect reduced motion. Interactive HTML can prefill, not send, a draft on an explicit click:

```js
parent.postMessage({
  source: "cohub.newChat", version: 1, type: "composer.apply",
  payload: { prompt: "Outline the next chapter." }
}, "https://cohub.live");
```

Adjust the target origin for other Cohub hosts. Optional payload fields: `model: { provider, id }` and `images: [{ url, name }]` (HTTPS).

## Default layout

```json
{"ui":{"workspace":{"defaultLayout":{"fileTree":"collapsed","window":{"kind":"file","path":"README.md"},"presentation":"focus"}}}}
```

`leftSidebar` and `fileTree`: `expanded` or `collapsed`; `filesColumn`: `visible` or `hidden`. Set `window` to a `file` or `board` by `path`, or a `port` by `port`. Presentation: `split`, `focus` or `fullscreen`.

Check on next entry without saved local layout or a `?window=` override. Mobile opens previews full screen.
