---
"@neta-art/cohub": minor
---

`session.prompt.submit` and `generation.submit` hooks receive `earlier`, what the person answered the hook before in the chat, so a hook can offer "don't ask again in this chat". `session.prompt.submit` 和 `generation.submit` hook 现在会收到 `earlier`（这个人在当前对话里对该 hook 的历史回答），便于提供“这个对话里不再询问”。
