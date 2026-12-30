# Themes

Edit `.cohub/theme.css` directly. Cohub loads the selected theme, then Home CSS, then the current Space's CSS. No Save is needed.

Prefer semantic tokens over component selectors. For a subtle ink tint on the built-in dark theme:

```css
:root[data-theme="dark"] {
  --bg-primary: #14131c;
  --bg-content: #1b1a25;
  --bg-surface: #242331;
  --bg-surface-hover: #302f40;
  --bg-input: var(--bg-content);
  --border-subtle: #38364a;
  --text-reading: #e7e4f3;
}
```

Use `:root[data-theme="light"]` for light variants. For small accents across themes, mix with existing colors rather than forcing one palette. Check `--text-primary`, `--text-secondary`, input and focus contrast on desktop and mobile. Keep controls visible; avoid broad overrides and `!important`.

To recover, open the page with `?theme=safe` and remove just the offending rules. Settings → General can disable the personal theme on this device.
