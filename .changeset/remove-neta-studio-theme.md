---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Remove the `neta-studio` built-in theme. `BOARD_THEME_IDS` and `BoardThemeId` no longer include it, and `cohub boards export --theme neta-studio` is rejected; use `dark` or `neta-pixel-dark` instead.
