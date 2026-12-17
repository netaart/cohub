---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": patch
---

Discord channels can declare their own slash commands in `config.commands`, with options, choices, attachments, `ephemeral` answers and `adminOnly` defaults. Each use reaches the Space's hooks as a `command` connection event, answered with the new `reply_command` and `reply_command_file` actions; `download_attachment` also takes a command's attachment `url`. Connection events carry `actor.role`, and the SDK exports `DiscordCommand` types. Discord 渠道可以在 `config.commands` 中声明自己的斜杠命令，支持参数、可选值、附件、仅本人可见的回复和默认仅管理员可用；每次使用会以 `command` 渠道事件交给 Space 的 Hook，用新的 `reply_command`、`reply_command_file` 动作回复，`download_attachment` 也能按 `url` 下载命令附件。渠道事件新增 `actor.role`，SDK 导出 `DiscordCommand` 类型。
