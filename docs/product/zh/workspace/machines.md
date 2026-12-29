---
title: 机器
description: 将电脑与 Cohub 配对，把它的文件夹作为 Space 提供：Cohub 和电脑上的 Harness 都能处理这些文件夹，文件始终留在电脑上。
seoDescription: 用 cohub machine up 将电脑与 Cohub 配对，经 Relay 把它的文件夹作为 Space 提供：Cohub 的 Agent 在云端处理这些文件夹，文件始终留在电脑上，电脑只发起出站连接；并可在资源库 → 机器中查看在线状态、重命名或移除已配对的机器。
---

本页说明如何将电脑与 Cohub 配对、把它的文件夹作为 Space 提供、共享它，以及如何管理已配对的机器。Cohub 从云端处理该文件夹；电脑上安装的 Harness（如 Claude Code、Codex）则在电脑上运行。文件留在电脑上，电脑只发起出站连接。

## 配对电脑

在已登录 Cohub CLI 的电脑上：

```bash
npm install -g @neta-art/cohub-cli
cohub machine up
```

对于未登录的电脑（例如服务器），打开 **资源库 → 机器**（`/machines`）并选择 **获取配对码**，或在其他地方运行 `cohub machine pair`，然后在那台电脑上运行显示的命令：

```bash
cohub machine up --pair ABCD-EFGH-JKMN
```

这一条命令会完成配对、在后台启动 Cohub，并在重启后自动恢复。它还会允许你在 Cohub 中查看和控制这台电脑的屏幕；不需要时可加上 `--no-display`。

配对前会先请你确认，因为 Cohub 的 Agent 将以你的用户身份在这台电脑上运行命令，拥有该用户对其文件的访问权限；在脚本中可传 `--yes` 跳过确认。配对码只能使用一次，10 分钟内有效。机器以主机名命名；若你已有同名机器，会追加 `-2`、`-3`……可在设置中或用 `cohub machine rename` 重命名。

## 启动和停止

`cohub machine down` 会停止 Cohub，直到电脑重启或你再次运行 `cohub machine up`。停止或重启会中断正在通过 Cohub 运行的命令，之后不会恢复。

`cohub machine logs --follow` 查看 Cohub 在这台电脑上的运行日志：连接、正在提供的文件夹和错误。加 `--level warn` 只看问题。

服务以当前用户身份运行，意外退出后会重试。在 Linux 上它随电脑启动，方法是为你的用户启用 linger（可用 `loginctl disable-linger` 撤销）；如果系统不允许，以及在 macOS 和 Windows 上，则在你登录后启动。`cohub machine service status` 查看状态，`cohub machine service uninstall` 取消自动启动，保留配对；之后用 `cohub machine up -d` 可以不带自动启动地运行。

在无法安装服务的环境（例如容器）里，`up` 会说明原因，并在后台运行到电脑重启为止。在任何电脑上加 `-d` 也是这样；`--foreground` 则让 Cohub 留在终端里，按 Ctrl-C 停止。

## 提供文件夹

电脑在线时，在 **资源库 → 机器** 中打开它，选择 **从文件夹新建 Space**，再选中它上面的任意文件夹。也可以在已配对的电脑上运行：

```bash
cohub machine serve ./project            # 以文件夹命名的新 Space
cohub machine serve ./project -s <space> # 已有的本地 Space
```

每个文件夹提供一个 Space。已用 `cohub runtime up` 关联的文件夹沿用原来的 Space，需先用 `cohub runtime down` 停止该 Runtime。机器在线时，该 Space 在资源库 → 机器中显示绿点（**已提供**）；**无法打开文件夹** 会附上原因，例如文件夹已被移动，或这台电脑尚未允许它。

电脑只提供允许过的文件夹。你是机主，用某个文件夹提供 Space 就等于允许它，无论是在页面上，还是用 `cohub machine serve`（在其他设备上加 `-m <机器>`）。共享给他人后，对方只能使用你已经允许的文件夹。这限制的是 Cohub 把哪些文件夹作为 Space 打开；Agent 运行的命令并不局限于这些文件夹。

```bash
cohub machine allow ~/projects               # 该文件夹及其中的一切
cohub machine allow /srv/projects -m <机器>  # 在你的另一台机器上允许
cohub machine disallow ~/projects            # 在那台电脑上运行：从中提供的 Space 将离线
```

`cohub machine status` 会列出电脑允许的文件夹。

`cohub machine unserve ./project` 停止提供。Space 及其对话会保留，在再次由机器提供之前处于离线状态。

## 使用 Claude Code、Codex 等本地 Harness

机器上的 Space 和其他本地 Space 一样：电脑上安装的 Claude Code、Codex、Pi 等 Harness 会和 Cohub 一起出现在输入框的模型选择器里，使用它们自己的登录和模型。点 Space 里的电脑图标，可以看到已连接的 Harness。

- 新安装或登录某个 Harness 后，在那台电脑上运行 `cohub machine down && cohub machine up`。
- 你自己的 Space 会自动导入文件夹内的历史对话，持续同步新对话，包括在 VS Code 里开始的对话。已单独开成 Space 的子文件夹除外。历史对话可能含有敏感信息，有对话查看权限的成员也能看到。
- 在已打开的 Space 里点电脑图标可查看同步状态，点**导入历史对话**可补导遗漏的记录。命令行使用 `cohub machine import -s <space>`（可加 `--harness codex --session <原生会话 ID>`），用 `cohub runtime status -s <space>` 看状态。
- 你把电脑共享给别人后，对方的 Space 只能使用 Cohub，不会从选择器里消耗你的 Claude 或 Codex 额度。对方在这台电脑上运行的命令仍以你的用户身份执行。
- 如果一个都没有出现，在那台电脑上更新 Cohub：`npm install -g @neta-art/cohub-cli@latest && cohub machine down && cohub machine up`。

## 在机器上运行命令

```bash
cohub run -m <机器> -- nvidia-smi
cohub run -m <机器> --async -- make render
```

命令在那台电脑上运行，工作目录是运行 Cohub 的用户的主目录。`cohub run` 从那里实时输出命令的输出，并以命令的退出码退出。按下 Ctrl-C、关闭终端或连接中断，命令都会继续运行；只有在那台电脑上重启 Cohub 才会中止它，此时这次运行会标记为已停止。

加上 `--async` 时，`cohub run` 打印任务 ID 后立即返回。用 `cohub tasks get <id>` 查看结果，用 `cohub tasks stop <id>` 停止它。Agent 在对话中运行的命令会出现在该 Space 的任务里，命令结束时会通知该对话。

在 **资源库 → 机器** 中打开机器，在 **命令** 里输入 `ls`，选择 **运行**。点开一条命令，可以查看完整的命令和输出；也可以停止它，或把它填回命令框再次使用。`cohub machine ls` 列出自己和他人共享的机器及在线状态，获得授权的 Chat Agent 也可使用。机器保留最近 100 次命令的日志，每次最多 1 GiB；Cohub 保留最后 64 KiB，电脑离线时显示这部分。

## 传输文件

无需创建 Space。选择 **传输文件**，上传时可直接浏览并选中目标文件夹；也可以使用 CLI。所在的文件夹需要先被允许；如果还没有，页面上可以直接允许：

```bash
cohub machine cp ./scene.blend gpu:~/projects/
cohub machine cp gpu:~/projects/result.mp4 ./
```

每次复制一个普通文件，不覆盖现有文件。机器路径用绝对路径或 `~/` 开头，上传到目录时末尾加 `/`。文件经 Relay 传输，单次上传受 Cloudflare 套餐的请求大小限制。

## 打开端口和操控屏幕

只有机主能开启这两项。

- **端口：** 像使用内网穿透（tunnel）一样，从任何地方打开电脑 `localhost` 上的服务，例如带热更新的开发服务、文件管理器或管理后台。在 **资源库 → 机器** 的 **公开端口** 中输入端口（例如 `5173`），选择 **公开**，再打开列出的网址。CLI 中可用 `cohub machine allow-port 5173 -m <机器>` 和 `cohub machine ports <机器>`。支持所有 HTTP 请求和 WebSocket。部分开发服务会拒绝未知域名，需要先允许该网址，例如在 Vite 中把 `server.allowedHosts` 设为 `[".cohub.live"]`。每个端口有自己的公网网址，固定不变，在你关闭端口之前一直有效：任何人拿到网址都能直接访问，无需登录 Cohub，所以只公开自带登录或可以公开的服务。在端口的 ⋯ 菜单中选择关闭，或用 `cohub machine disallow-port` 会立即关闭它。
- **查看屏幕：** 配对后默认开启，除非配对时加了 `--no-display`。打开机器就会显示主屏：画面先经 Cohub 中继立即出现，随后切换为实时视频，双方网络允许时由你和电脑直连传输。视频连不通时画面仍会保留，更新频率较低，并随网速调整。可以像坐在电脑前一样使用鼠标和键盘；在手机上可以点按、双指缩放，或切换到触控板模式。画面不可见时暂停。Linux 的实时视频需要 `ffmpeg`（GNOME 上为 GStreamer），没有时画面仍会更新。需要系统允许截屏和输入：macOS 上请在系统设置中允许「屏幕录制」和「辅助功能」，Linux 需要 X11 会话、GNOME，或 niri、Sway、Hyprland 等 Wayland 合成器。Wayland 下的 GNOME 会在配对或运行 `cohub machine display enable` 时在电脑屏幕上询问，在那里允许一次即可（[所需组件](/zh/docs/workspace/displays)）。只有在那台电脑上才能更改：`cohub machine display disable` 关闭，`cohub machine display enable` 开启。此前配对的电脑保持关闭，需要在那台电脑上开启。

## 共享机器

```bash
cohub machine share <机器> @alex     # 会先请你确认；--yes 跳过确认
cohub machine unshare <机器> @alex
```

也可以在资源库 → 机器中打开该机器的 ⋯ 菜单，选择 **共享**。共享需要用户名，请先在「通用」设置中设定：对方看到的机器名为 `<你的用户名>/<机器>`。

对方会在资源库 → 机器的 **共享给你的** 和 `cohub machine` 中看到它。他们可以把它允许的文件夹作为自己的 Space 提供（用 **从文件夹新建 Space** 或 `cohub machine serve -m <所有者>/<机器> <路径>`），也可以用 `cohub run -m <所有者>/<机器>` 在上面运行命令。他们的命令以你在那台电脑上的用户身份执行，可访问该用户的全部文件（不限于允许的文件夹），包括你的 Cohub 登录信息与机器配置；对方允许在其 Space 中对话的人也可以在上面运行命令。只与你愿意给予这种访问权限的人共享。

你能看到他们在你机器上的 Space 和命令，并可以停止其中任何一个。停止共享，或对方运行 `cohub machine leave <所有者>/<机器>`，会停止他们的命令并让他们的 Space 离线；Space 及其对话会保留。

## 各部分在哪里运行

- Space 中的对话在云端运行 Cohub 的 Agent，其文件与命令工具经 Relay 以你在那台电脑上的用户身份作用于该文件夹。
- 网页中的下载、音视频和 HTML 预览资源经 Relay 直接从电脑传输，不经过 Cohub 的 API。
- 每个 Space 有独立的文件监听与进程。提供文件夹不会自动开放屏幕或端口。

## 移除机器

在资源库 → 机器中或用 `cohub machine rm <name>` 移除。它的 Space 会保留并处于离线状态，电脑会立即断开。在该电脑上运行 `rm` 还会删除本地凭据。
