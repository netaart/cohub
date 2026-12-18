---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Machines: pair a computer with Cohub and serve Spaces from its folders through the relay. `client.machines` lists, pairs, renames and removes machines and serves or stops serving a Space from a folder; `cohub machine up` pairs this computer (or another with `cohub machine pair` and `--pair <code>`) and serves its Spaces, `cohub machine serve [dir]` makes a folder a Space, `cohub run -m <machine>` runs a command in a fresh folder on a machine (`client.machines.run`), and `cohub machine share` / `unshare` / `leave` (`client.machines.share`, `unshare`, `leave`) share a machine with other users by username, who reach it as `<owner>/<name>`. 机器：把电脑与 Cohub 配对，经 Relay 从其文件夹提供 Space。`client.machines` 可列出、配对、重命名、移除机器，并从文件夹提供或停止提供 Space；`cohub machine up` 配对本机（或用 `cohub machine pair` 与 `--pair <code>` 配对另一台）并提供其 Space，`cohub machine serve [dir]` 把文件夹作为 Space 提供，`cohub run -m <machine>` 在机器上的新文件夹中运行命令（`client.machines.run`），`cohub machine share` / `unshare` / `leave`（`client.machines.share`、`unshare`、`leave`）按用户名与他人共享机器，对方以 `<所有者>/<名称>` 使用它。
