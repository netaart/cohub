---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Use `cohub machine ls` to discover machines, `cp` to transfer files, `ports` to preview allowed HTTP services, `display` for screen snapshots and input, and `service` for automatic startup. The SDK exposes these remote actions under `client.machines`.

用 `cohub machine ls` 查看可用机器，`cp` 传输文件，`ports` 预览允许的 HTTP 服务，`display` 查看和操作屏幕，`service` 管理自动启动。SDK 通过 `client.machines` 提供远程操作。

Machines: pair a computer with Cohub and serve Spaces from its folders through the relay. `client.machines` lists, pairs, renames and removes machines and serves or stops serving a Space from a folder; `cohub machine up` pairs this computer (or another with `cohub machine pair` and `--pair <code>`) and serves its Spaces, `cohub machine serve [dir]` makes a folder a Space, `cohub run -m <machine>` runs a command on a machine as a Task Run and streams its output from there (`client.machines.run`, `client.machines.output`), and `cohub machine share` / `unshare` / `leave` (`client.machines.share`, `unshare`, `leave`) share a machine with other users by username, who reach it as `<owner>/<name>`. 机器：把电脑与 Cohub 配对，经 Relay 从其文件夹提供 Space。`client.machines` 可列出、配对、重命名、移除机器，并从文件夹提供或停止提供 Space；`cohub machine up` 配对本机（或用 `cohub machine pair` 与 `--pair <code>` 配对另一台）并提供其 Space，`cohub machine serve [dir]` 把文件夹作为 Space 提供，`cohub run -m <machine>` 在机器上以任务形式运行命令，并从机器实时读取输出（`client.machines.run`、`client.machines.output`），`cohub machine share` / `unshare` / `leave`（`client.machines.share`、`unshare`、`leave`）按用户名与他人共享机器，对方以 `<所有者>/<名称>` 使用它。
