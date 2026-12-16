---
"@neta-art/cohub": minor
---

The host bridge adds `app.update`: a native app that updates itself reports `{ current, ready }` through `app.update.status` and `app.update.changed`, and installs the ready version on `app.update.apply`. 宿主桥新增 `app.update`：能自我更新的原生应用通过 `app.update.status` 与 `app.update.changed` 报告 `{ current, ready }`，并在 `app.update.apply` 时安装已就绪的版本。
