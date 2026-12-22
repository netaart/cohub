---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

`cohub machine up` now sets a computer up in one step: it pairs, runs in the background, comes back after a restart and lets you view its screen from Cohub. Use `--foreground` to stay in the terminal, `-d` to skip automatic startup and `--no-display` to keep the screen private. Allow ports and folders on another of your machines with `-m`, or `client.machines.allowPort`, `disallowPort` and `allowFolder`. Read what it logged with `cohub machine logs`. A Space served by a machine now reports `machine` in its Runtime status.

`cohub machine up` 现在一步完成设置：配对、转到后台运行、重启后自动恢复，并允许你在 Cohub 中查看它的屏幕。`--foreground` 留在终端运行，`-d` 不设置自动启动，`--no-display` 不开放屏幕。加上 `-m`，或使用 `client.machines.allowPort`、`disallowPort` 和 `allowFolder`，可以在其他设备上允许自己机器的端口和文件夹。用 `cohub machine logs` 查看运行日志。由机器提供的 Space 现在会在 Runtime 状态中返回 `machine`。
