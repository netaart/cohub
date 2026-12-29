---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`requestSource` accepts `product` and `platform` (`X-Cohub-Source-Product`, `X-Cohub-Source-Platform`), causal child Turns and replies inherit `origin.product` (read via `readTurnProduct(meta)`), and user-token requests record the verified `meta.oauthClientId` on Turns and new Sessions. `client.notifications.setLocale(locale, { ifUnset })` supports initializing an unset account locale without overwriting an existing user choice. Browser clients must deploy against an updated API before sending the new `X-Cohub-Source-*` headers. `requestSource` 新增 `product` 与 `platform`（`X-Cohub-Source-Product`、`X-Cohub-Source-Platform`），子 Turn 与 reply 自动继承 `origin.product`（可通过 `readTurnProduct(meta)` 读取），用户令牌请求在 Turn 与新建 Session 上记录服务端验签的 `meta.oauthClientId`。`client.notifications.setLocale(locale, { ifUnset })` 支持仅在账号尚未设置语言时初始化语言偏好。浏览器端须在 API 更新后再发送新增的 `X-Cohub-Source-*` 请求头。
