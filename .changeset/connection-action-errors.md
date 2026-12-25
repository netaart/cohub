---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

A Feishu connection action that Feishu refuses now fails with `connection_provider_rejected` (400) instead of a 502, and its error body carries `upstream` with Feishu's `code`, `message` and `logId`. `cohub connections run` prints the log ID, and names Cloudflare errors with their ray ID. A Feishu message's `content` string must be a JSON object. 飞书拒绝连接动作时，现在返回 `connection_provider_rejected`（400）而不是 502，错误内容新增 `upstream`，包含飞书的 `code`、`message` 和 `logId`。`cohub connections run` 会显示日志 ID，遇到 Cloudflare 错误时显示其名称和 ray ID。飞书消息的 `content` 为字符串时必须是 JSON 对象。
