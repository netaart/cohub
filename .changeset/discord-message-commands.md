---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Discord channels can declare message context menu commands with `type: "message"` in `config.commands`. Both slash and message commands support `nameLocalizations` and report the invoker's `locale`. Message commands include `targetMessage`, and `reply_command` can suppress link previews with `suppressEmbeds`. Discord 渠道可在 `config.commands` 中用 `type: "message"` 声明消息右键命令。斜杠命令和消息命令均支持 `nameLocalizations`，并提供调用者的 `locale`。消息命令包含 `targetMessage`，`reply_command` 可用 `suppressEmbeds` 隐藏链接预览。
