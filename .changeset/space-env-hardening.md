---
"@neta-art/cohub-cli": minor
---

`cohub spaces env ls | set <name> | rm <name>` manages Space env vars. `set` reads the value from stdin, a hidden prompt, or `--from-file`, so long multi-line values such as a kubeconfig never land in shell history; `ls` shows names and sizes, never values. 新增 `cohub spaces env ls | set <name> | rm <name>` 管理 Space 环境变量。`set` 从 stdin、隐藏输入提示或 `--from-file` 读取值，kubeconfig 这类多行长值不会进入 shell 历史；`ls` 只显示名称和大小，不显示值。
