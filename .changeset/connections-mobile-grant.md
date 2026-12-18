---
"@neta-art/cohub": minor
---

`connections.authorize({ mobile: true })` starts a Discord authorization whose consent returns to Discord's mobile app (`discord-<client id>:/authorize/callback`, for the Discord Social SDK); `connections.grant(id, code)` completes it with the code the app received. `connections.authorize({ mobile: true })` 发起一次由 Discord 移动端 App 回跳的授权（`discord-<client id>:/authorize/callback`，供 Discord Social SDK 使用）；`connections.grant(id, code)` 用 App 收到的 code 完成授权。
