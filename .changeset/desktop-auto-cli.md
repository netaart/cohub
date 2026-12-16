---
"@neta-art/cohub-cli": patch
"@neta-art/cohub": patch
---

The desktop app puts its bundled `cohub` in the terminal on its own when the terminal has none, without replacing another `cohub` or asking for administrator rights. `cli.about` and `cohub version --json` report `pathKnown`, false when the terminal's PATH could not be read. 桌面应用在终端里还没有 `cohub` 时会自动接入自带的版本，不会覆盖已有的 `cohub`，也不会要求管理员权限。`cli.about` 和 `cohub version --json` 新增 `pathKnown`，读不到终端的 PATH 时为 false。
