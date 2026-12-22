---
"@neta-art/cohub": minor
---

`session.prompt.submit` and `generation.submit` hooks receive `context.locale`, the language the user reads Cohub in, and `context.env`, what the client sent with the prompt, so a hook can word its question for the person it asks. `session.prompt.submit` 和 `generation.submit` hook 现在会收到 `context.locale`（用户使用 Cohub 的语言）和 `context.env`（客户端随消息附带的环境变量），便于用对方的语言提问。
