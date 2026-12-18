---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": patch
---

Allow for this chat on a local Claude Code card now keeps the rule Claude Code suggests, such as `Bash(npm run *)`, an added directory or file edits, instead of only the exact command, so the chat stops asking for each similar command. The card lists what it keeps (`remembers` on approval cards), a running Claude Code process applies it at once, and a new one starts with it. With a Gateway that cannot show `remembers`, only the exact command or file is kept, as before. 本地 Claude Code 审批卡片上的“本对话内都允许”现在会记住 Claude Code 建议的规则（如 `Bash(npm run *)`、新增目录或文件修改），而不只是这一条命令，同一对话里同类命令不再反复询问。卡片会列出将记住的范围（审批卡片新增 `remembers`），正在运行的 Claude Code 进程立即生效，新启动的进程也会带上这些规则。Gateway 无法显示 `remembers` 时，仍只记住这一条命令或文件。
