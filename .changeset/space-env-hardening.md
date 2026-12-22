---
"@neta-art/cohub-cli": minor
"@neta-art/cohub": minor
---

`cohub spaces env ls | set <name> | rm <name>` manages Space env vars. `set` reads the value from stdin, a hidden prompt, or `--from-file`, so long multi-line values such as a kubeconfig never land in shell history; `ls` shows names, kinds and sizes, never values. An env is a secret, hidden from the output of commands the Agent runs, or plain: new ones are secrets unless set with `--plain`, existing ones are plain until `cohub spaces env mark <name> secret`. The SDK takes `secret` on `env.create` and `env.update`. 新增 `cohub spaces env ls | set <name> | rm <name>` 管理 Space 环境变量。`set` 从 stdin、隐藏输入提示或 `--from-file` 读取值，kubeconfig 这类多行长值不会进入 shell 历史；`ls` 只显示名称、类型和大小，不显示值。环境变量分为密钥和普通变量，密钥会在 Agent 所运行命令的输出中隐藏：新增的默认是密钥，可用 `--plain` 设为普通变量；已有的都是普通变量，可用 `cohub spaces env mark <name> secret` 改为密钥。SDK 的 `env.create` 和 `env.update` 支持 `secret`。
