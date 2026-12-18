---
title: 机器
description: 将电脑与 Cohub 配对，把它的文件夹作为 Space 提供：Cohub 的 Agent 在云端处理这些文件夹，文件始终留在电脑上。
seoDescription: 用 cohub machine up 将电脑与 Cohub 配对，经 Relay 把它的文件夹作为 Space 提供：Cohub 的 Agent 在云端处理这些文件夹，文件始终留在电脑上，电脑只发起出站连接；并可在设置 → 机器中查看在线状态、重命名或移除已配对的机器。
---

本页说明如何将电脑与 Cohub 配对、把它的文件夹作为 Space 提供、共享它，以及如何管理已配对的机器。Cohub 的 Agent 在云端运行并处理该文件夹；文件留在电脑上，电脑只发起出站连接。

## 配对电脑

在已登录 Cohub CLI 的电脑上：

```bash
npm install -g @neta-art/cohub-cli
cohub machine up -d
```

对于未登录的电脑（例如服务器），打开 **设置 → 机器**（`/settings/machines`）并选择 **获取配对码**，或在其他地方运行 `cohub machine pair`，然后在那台电脑上运行显示的命令：

```bash
cohub machine up --pair ABCD-EFGH-JKMN
```

配对前会先请你确认，因为 Cohub 的 Agent 将以你的用户身份在这台电脑上运行命令，拥有该用户对其文件的访问权限；在脚本中可传 `--yes` 跳过确认。配对码只能使用一次，10 分钟内有效。机器以主机名命名；若你已有同名机器，会追加 `-2`、`-3`……可在设置中或用 `cohub machine rename` 重命名。

`cohub machine up` 在前台运行，按 Ctrl-C 停止；`-d` 让它在后台运行，`cohub machine down` 停止它。

## 提供文件夹

在已配对的电脑上：

```bash
cohub machine serve ./project            # 以文件夹命名的新 Space
cohub machine serve ./project -s <space> # 已有的本地 Space
```

每个文件夹提供一个 Space。已用 `cohub runtime up` 关联的文件夹沿用原来的 Space，需先用 `cohub runtime down` 停止该 Runtime。机器在线时，该 Space 在设置 → 机器中显示为 **已提供**；**无法打开文件夹** 会附上原因，例如文件夹已被移动，或这台电脑尚未允许它。

电脑只提供在本机允许过的文件夹，`cohub machine serve` 会允许你提供的文件夹。这限制的是 Cohub 把哪些文件夹作为 Space 打开；Agent 运行的命令并不局限于这些文件夹。若要在其他设备上用 `cohub machine serve -m <机器> <路径>` 提供文件夹，请先在那台电脑上允许它：

```bash
cohub machine allow ~/projects      # 该文件夹及其中的一切
cohub machine disallow ~/projects   # 从中提供的 Space 将离线
```

`cohub machine status` 会列出电脑允许的文件夹。电脑在线时，可在设置 → 机器中选择 **提供文件夹** 浏览这些文件夹，并把选中的文件夹作为新 Space 提供。

`cohub machine unserve ./project` 停止提供。Space 及其对话会保留，在再次由机器提供之前处于离线状态。

## 在机器上运行命令

```bash
cohub run -m <机器> -- nvidia-smi
cohub run -m <机器> --async -- make render
```

命令在那台电脑上运行，工作目录是运行 Cohub 的用户的主目录。`cohub run` 从那里实时输出命令的输出，并以命令的退出码退出。按下 Ctrl-C、关闭终端或连接中断，命令都会继续运行；只有在那台电脑上重启 Cohub 才会中止它，此时这次运行会标记为已停止。

加上 `--async` 时，`cohub run` 打印任务 ID 后立即返回。用 `cohub tasks get <id>` 查看结果，用 `cohub tasks stop <id>` 停止它。Agent 在对话中运行的命令会出现在该 Space 的任务里，命令结束时会通知该对话。

设置 → 机器会列出每台机器最近的命令。选择一条可以查看输出，运行中的命令也可以在这里停止。完整输出保存在那台电脑上；Cohub 保留最后 64 KB，电脑离线时显示这部分。

## 共享机器

```bash
cohub machine share <机器> @alex     # 会先请你确认；--yes 跳过确认
cohub machine unshare <机器> @alex
```

也可以在设置 → 机器中对该机器选择 **共享**。共享需要用户名，请先在「通用」设置中设定：对方看到的机器名为 `<你的用户名>/<机器>`。

对方会在设置 → 机器的 **共享给你的** 和 `cohub machine` 中看到它。他们可以把它允许的文件夹作为自己的 Space 提供（用 **提供文件夹** 或 `cohub machine serve -m <所有者>/<机器> <路径>`），也可以用 `cohub run -m <所有者>/<机器>` 在上面运行命令。他们的命令以你在那台电脑上的用户身份执行，可访问该用户的全部文件（不限于允许的文件夹），包括你的 Cohub 登录信息与机器配置；对方允许在其 Space 中对话的人也可以在上面运行命令。只与你愿意给予这种访问权限的人共享。

你能看到他们在你机器上的 Space 和命令，并可以停止其中任何一个。停止共享，或对方运行 `cohub machine leave <所有者>/<机器>`，会停止他们的命令并让他们的 Space 离线；Space 及其对话会保留。

## 各部分在哪里运行

- Space 中的对话在云端运行 Cohub 的 Agent，其文件与命令工具经 Relay 以你在那台电脑上的用户身份作用于该文件夹。
- 网页中的下载和音视频经 Relay 直接从电脑传输，不经过 Cohub 的 API。
- 每个 Space 有独立的文件监听与进程。电脑的屏幕和端口不会共享。

## 移除机器

在设置 → 机器中或用 `cohub machine rm <name>` 移除。它的 Space 会保留并处于离线状态，电脑会立即断开。在该电脑上运行 `rm` 还会删除本地凭据。
