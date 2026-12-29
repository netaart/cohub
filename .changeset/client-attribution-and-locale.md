---
"@neta-art/cohub": minor
---

User-token requests record the verified OAuth `client_id` as `meta.oauthClientId` on Turns and newly created or forked Sessions, and causal child Turns and replies inherit `meta.origin.oauthClientId` (read via `readTurnOAuthClientId(meta)`). `client.notifications.setLocale(locale, { ifUnset })` initializes an unset account locale without overwriting an existing user choice, and `client.notifications.updatePushTargetLocale(deviceId, locale)` updates an active push registration's locale in place. 用户令牌请求在 Turn 与新建或 Fork 的 Session 上记录服务端验签的 `meta.oauthClientId`，派生子 Turn 与 reply 自动通过 `meta.origin.oauthClientId` 继承（可通过 `readTurnOAuthClientId(meta)` 读取）。`client.notifications.setLocale(locale, { ifUnset })` 支持仅在账号未设置语言时初始化语言偏好，`client.notifications.updatePushTargetLocale(deviceId, locale)` 支持原地更新活跃推送目标的语言。
