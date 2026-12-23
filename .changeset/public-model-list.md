---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`client.models.list()`, `listMultimodal()` and `listDecision()` work without a token and return the public platform catalog. `cohub models ls` and `cohub models show` work signed out and list the public platform catalog. `GET /api/models` no longer returns connection fields such as `api`, `baseUrl`, `headers` and `compat` for LLM models. `client.models.list()`、`listMultimodal()` 和 `listDecision()` 无需 token 即可返回平台公开目录。未登录也能使用 `cohub models ls` 和 `cohub models show` 查看平台公开目录。`GET /api/models` 的 LLM 模型不再返回 `api`、`baseUrl`、`headers`、`compat` 等连接字段。
