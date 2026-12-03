---
title: Files 与 Sandbox
description: 管理 Space 的 /workspace 工作区文件，在云端 Sandbox 中运行命令，配置镜像、计算规格、休眠与 .cohub/setup.sh 启动脚本，以及预览端口。
seoDescription: 在 Cohub 中管理 Space 工作区文件，通过 cohub spaces files 与 cohub run 读写文件并执行命令，配置云端 Sandbox 计算规格、镜像、休眠策略、.cohub/sandbox.json 与 .cohub/setup.sh 启动脚本，以及预览监听端口。
---

本页说明如何管理 Space 中位于 `/workspace` 的持久文件，使用 `cohub run` 在云端 Sandbox 中执行命令，配置计算规格、镜像、休眠策略与 `.cohub/setup.sh` 启动脚本，预览监听端口，以及了解本地 Runtime 的能力边界。

## 工作区文件（`/workspace`）

`/workspace` 下的文件是 Space 的持久状态，由你、该 Space 中的所有 Chat 与已发布 App 共同读写，并在云端 Sandbox 休眠或重启后保留。

- **Web 端：** 浏览目录树、打开并编辑文本文件、上传本地文件或目录、新建文件夹、移动或删除路径，以及对照最近一次 Save 查看待保存更改。
- **CLI（`cohub spaces files`）：** 当当前目录位于 Space 工作区内（Sandbox 中的 `/workspace` 或已绑定的本地 Runtime 目录）时，路径相对当前目录解析；省略路径表示 Space 根目录。命令输出中的路径（例如 `ls --json`）统一相对 Space 根目录。

```bash
cohub -s <space> spaces files ls [path] [--json]
cohub -s <space> spaces files cat <paths...> [--json]
cohub -s <space> spaces files cp [-r] [-n] [-p] [--json] <src...> <dst>
cohub -s <space> spaces files write <path> -c "hello" [-e utf-8|base64]
cohub -s <space> spaces files write <path> < ./local-file.txt
cohub -s <space> spaces files upload <paths...> [--dir <path>] [--json]
cohub -s <space> spaces files mkdir <path>
cohub -s <space> spaces files rm <path> [-r]
cohub -s <space> spaces files mv <from> <to>
cohub -s <space> spaces files diff [path] [--json]
```

几个容易忽略的读写细节：

- **`write` 的 stdin 行为：** 省略 `-c` / `--content` 且标准输入不是交互终端（non-TTY）时，`cohub spaces files write <path>` 会直接从标准输入读取内容（如 `< file` 或管道输入）。该命令**没有** `--stdin` 参数。
- **`cat` 的二进制保护：** 重定向输出时可安全传输原始字节（`cohub spaces files cat assets/logo.png > logo.png`），直接输出到交互终端时会拒绝打印二进制内容；同时支持跨 Space 路径（`<space>:<path>`）。
- **`cp` 跨 Space 与本地传输：** 用法与 `scp` 一致。`<space>:<path>` 用 Space ID、`username/slug` 或自有 Space slug 指定目标（若本地文件名含 `:` 请写成 `./name`）。声明了 `-s` 或 `COHUB_SPACE_ID` 时，裸路径指向当前 Space，否则指向本地磁盘；`/workspace` 之外的绝对路径一律视为本地文件。`-r` 递归拷贝目录，`-n`（`--no-clobber`）不覆盖已有文件，`-p`（`--preserve`）保留修改时间（上传操作不保留）。
- **没有 `stat` 与 `download` 子命令：** 查看元数据（`name`、`type`、`size`、`mtimeMs`）请用 `ls --json`，下载文件请用 `cat ... > <file>` 或 `cp`。

### 目录列表分页与文件监听

- **目录列表分页：** `/fs/tree` 接口支持 `pagination=true`、`limit`（范围 `1`–`5000`，默认 `1000`）与不透明游标 `cursor`，返回 `nextCursor` 与 `truncated`。受可见性过滤影响，空页仍可能带有 `nextCursor`，因此分页必须以 `nextCursor` 为准。CLI 的 `spaces files ls` 与 SDK 默认的 `files.list()` 会自动拉取全部分页；若后续分页失败，整个调用直接报错，不会返回不完整结果。
- **文件监听：** 监听器只产生缓存失效提示，从不修改用户文件，文件系统 RPC 始终是权威来源。macOS 使用原生 FSEvents、Windows 在根目录单个句柄上使用 `ReadDirectoryChangesW`、Linux 使用 `inotify`/fsnotify，并提供每 5 秒一轮的轮询扫描降级模式（最多保留 250,000 个条目，可通过 `COHUB_FILEWATCH_BACKEND=auto|fsevents|readdcw|fsnotify|scan` 指定）。上传与拷贝暂存项 `.cohub-upload.*` 以及 socket、FIFO、设备节点不会上报。状态通过 `RuntimeStatus.fileWatcher` 上报，Redis TTL 为 60 秒；缺失或过期代表状态未知，不代表健康。

## 在工作区执行命令（`cohub run`）

使用 `cohub run` 可直接在 Space 的 `/workspace` 中执行 Shell 命令，无需开启一轮 Chat 对话：

```bash
cohub run -s <space> -- npm test
cohub run -s <space> -c "pnpm build && ls -la dist"
cohub run -s <space> --async --json -- ./scripts/build.sh
```

已验证参数：`-s` / `--space <space>`、`--base-url <url>`、`-c` / `--command <cmd>`、`--async`、`--json`。

- 默认等待命令完成（等待超时 6 小时零 60 秒，每 1500 ms 轮询一次）并输出日志与退出码。
- 传入 `--async` 可提交后立即返回 `taskRunId`。
- 传入 `--json` 时，结果包含 `exitCode`、`durationMs`、`output`、`truncated` 与终止原因。

## 云端 Sandbox

每个云端 Space 运行在独立的 Sandbox 容器中。可在 Web 端打开 **Space 设置 → Sandbox**（`/spaces/:id/settings#sandbox`），或在 CLI 中使用 `cohub spaces config` 与 `cohub spaces setup` 管理（**没有** `cohub spaces sandbox` 子命令）。

Sandbox 生命周期状态包括 `pending`、`provisioning`、`ready`、`running`、`stopping`、`stopped`、`error`、`terminated`；停止原因包括 `idle`、`manual`、`replaced`、`cleanup`、`disconnected`。

### 计算规格

在 **Space 设置 → Sandbox → 计算规格** 或通过 `cohub spaces config <space> --spec <standard|boost|ultra|auto>` 切换：

| 规格 | 名称 | 资源上限 | 订阅要求 |
| --- | --- | --- | --- |
| `standard` | Standard | 2 vCPU · 4Gi 内存 | 所有套餐（默认） |
| `boost` | Boost | 4 vCPU · 8Gi 内存 | Pro |
| `ultra` | Ultra | 4 vCPU · 12Gi 内存 | Max |

- 仅变更计算规格且镜像未变时，运行中的云端 Sandbox 支持原地调整资源。
- 传入 `--spec auto`（或在界面清除显式覆盖）可重新继承 `.cohub/sandbox.json` 与 Mod 的配置；显式选择 `standard` 属于覆盖而非继承。
- 若配置文件请求的规格超出 Space 所有者的套餐权益，实际算力会被限制在可用档位，同时保留原始请求偏好以便查看。

### 镜像

在 **Space 设置 → Sandbox → 镜像** 或通过 `cohub spaces config <space> --image <default|game|auto>` 选择镜像：

| 镜像 | 界面名称 | 内置工具 |
| --- | --- | --- |
| `default` | 通用开发 | 常规语言运行时、NumPy、Chrome、Xvfb、FFmpeg、构建工具、OpenGL/EGL 加载库 |
| `game` | 游戏开发 · CPU | 包含 `default` 全部工具，外加 Godot 4.5.2、Blender、Mesa 软件渲染、Vulkan 诊断工具、SDL 开发库、CMake、Ninja，以及 256 MiB 内存挂载 `/dev/shm`（计入容器内存） |

- 两种镜像均不挂载 GPU。使用 `game` 镜像时，Godot 建议使用 Compatibility 渲染器；Blender Cycles CPU 渲染需显式设置 `scene.cycles.device = 'CPU'` 与 `scene.cycles.use_denoising = False`（未内置 OpenImageDenoise）。
- 未内置 Godot 导出模板、Android SDK、.NET、Unity 与 Unreal；项目依赖与导出工具请安装在 `/workspace` 持久目录内。
- 切换镜像需要重启 Sandbox 生效，不会清空工作区与资产卷。

### `.cohub/sandbox.json` 与优先级

项目工作区或 Mod 可以通过 `.cohub/sandbox.json`（合法 JSON，最大 16 KiB，且不能跳出工作区）声明 Sandbox 偏好：

```json
{
  "version": 1,
  "image": "game",
  "spec": "boost"
}
```

`image` 与 `spec` 均为可选项，仅接受 `default`/`game` 与 `standard`/`boost`/`ultra`。不支持自定义镜像地址、启动命令、环境变量、挂载卷或特权参数。

配置按字段从低到高逐级合并：

1. 平台默认值（`default`、`standard`）
2. 已启用的 Mods（按既有排序，靠后的 Mod 覆盖靠前的 Mod）
3. 项目自身的 `.cohub/sandbox.json`
4. 显式 Space 设置（**Space 设置 → Sandbox** 或 `cohub spaces config`）

关键行为：

- **Mod 修改需先 Save：** Mod 的 `.cohub/sandbox.json` 从该 Mod Space 已发布的最新 Save（checkpoint）读取，而非未保存的工作目录。修改 Mod 后必须创建 Save，下游 Space 才会继承新配置。
- **修改文件不会自动重启：** 编辑 `.cohub/sandbox.json` 或更新 Mod Save 不会中断正在运行的 Sandbox，界面会提示 **重启后生效**，在下一次创建、唤醒或手动重启时生效。

### 休眠、工作区占用与重启

- **休眠：** 在 **Space 设置 → Sandbox → 休眠** 或通过 `cohub spaces config <space> --auto-destroy <idle|never> --idle-ttl <seconds>` 设置。Web 预设包含 5 分钟、15 分钟、1 小时（生产默认 3600 秒）、6 小时、24 小时与 **从不**；CLI 的 `--idle-ttl` 上限为 `2592000` 秒（30 天）。
- **工作区占用：** **Space 设置 → Sandbox → 工作区占用** 展示 `/workspace` 的空间占用与统计时间。写入 `/workspace` 之外（容器可写层）的软件与文件是临时的，容器重建后会丢失。
- **重启 Sandbox：** 在 **Space 设置 → Sandbox** 点击 **重启 Sandbox** 可重建容器。运行中的进程与正在执行的 Agent 轮次会停止，`/workspace` 文件保持不变。

## 启动脚本（`.cohub/setup.sh`）

云端 Sandbox 在工作区初始化完成（`space.meta.bootstrap` 变为 `ready`）后，按约定自动发现并执行 `.cohub/setup.sh`。旧路径 `.agents/setup.sh` 不会被执行，也不存在回退或自动迁移。

### 发现与执行顺序

每个新启动的云端 Sandbox 进程会以 Bash 串行执行以下存在的脚本（无需可执行权限），工作目录统一为 `$WORKSPACE_DIR`：

1. `/configs/user/.cohub/setup.sh` —— 由 Home Space 创建 Save 后将 `.cohub/setup.sh` 只读投影到 `/configs/user/.cohub`（不会挂载其他用户 `.cohub/` 文件或模型凭证）
2. `/mods/<slug>/.cohub/setup.sh` —— 按已启用 Mod 排序依次执行
3. `/workspace/.cohub/setup.sh` —— 当前 Space 自身的启动脚本

每个脚本运行在独立进程中（`export` 不会影响后续脚本或 Sandbox 环境）。`COHUB_SETUP_DIR` 指向当前脚本所在目录，`WORKSPACE_DIR` 指向宿主工作区：

```bash
#!/usr/bin/env bash
set -euo pipefail
cd "$WORKSPACE_DIR"
pnpm install --frozen-lockfile
```

### 执行语义、状态与日志

- **按 Sandbox 进程幂等执行：** 每个 Sandbox 进程只自动执行一次（刷新浏览器、断线重连不会重复运行），但在 Sandbox 重启或重建后会重新运行；脚本应保持幂等且不覆盖用户数据。
- **超时与失败处理：** 单个脚本超时时间为 5 分钟，且必须正常退出（它不是进程管理器，不支持在后台常驻服务）。任一步骤失败会中止后续脚本并将 Sandbox 标记为 `degraded`，但文件访问与修复命令仍保持可用；启动脚本待执行期间，Agent 轮次会等待。
- **查看状态与日志：** 在 **Space 设置 → Sandbox → 启动脚本** 查看每步结果，或在 CLI 执行：

```bash
cohub -s <space> spaces setup [space] [--json]
```

完整输出流式写入 `.cohub/system/setup/<run-id>/<step-number>/`（`stdout.log`、`stderr.log`、`result.json`）。日志跨重建持久化并计入工作区占用，同时受 `.cohub/system/` 强制排除规则保护，不会进入 Save。

## 端口与实时预览

当 Sandbox 中的进程监听端口后，Cohub 会在 **端口** 面板中展示该端口及状态（**监听中**、**已关闭**、**检测中**）。

在端口预览中你可以：

- 点击 **刷新预览** 重新加载（开发服务器关闭后预览卡片仍会保留，服务恢复后可直接刷新）
- 点击 **在新窗口打开** 绕开加载缓慢或禁止 iframe 嵌入的响应头
- 点击 **复制链接** 获取预览地址
- 点击 **发布 App** 将该监听端口直接发布为 App

静态 HTML 文件可直接在文件树中预览并发布，无需保持常驻服务进程。

## 本地 Runtime 与显示画面

- **本地 Runtime：** Space 也可以连接你本机的本地目录，而不使用云端 Sandbox（详见 [本地 Runtime](/zh/docs/workspace/local-runtime)）。云端环境偏好（`.cohub/sandbox.json`、镜像、计算规格）不会改变本地 Sandbox，且 **本地 Space 永远不会自动执行 `.cohub/setup.sh`**（包括用户级与 Mod 级脚本）。如果本机工作区根目录被移动或替换，文件监听会进入降级状态，需要重启本地 Runtime 重新绑定。
- **显示画面：** 带有虚拟屏幕或连接显示设备的 Space 可通过 `cohub -s <space> spaces displays` 查看（详见 [屏幕与显示](/zh/docs/workspace/displays)）；常规 Web 与命令行开发使用端口预览与 `cohub run` 即可。

## 边界与常见错误

- **`files write` 没有 `--stdin` 参数：** 传入 `--stdin` 会报未知选项错误。省略 `-c` 后直接重定向或管道输入即可（`cohub -s <space> spaces files write path < file`）。
- **没有 `cohub spaces sandbox` 命令：** 镜像、算力规格与休眠通过 `cohub spaces config <space>` 配置，启动脚本状态通过 `cohub spaces setup [space]` 查看。
- **重启 Sandbox 后系统包丢失：** 安装在 `/workspace` 之外的系统包或全局工具位于容器临时可写层，容器替换后会清除。请将依赖留在 `/workspace` 内，或通过 `.cohub/setup.sh` 幂等安装。
- **非法的 `.cohub/sandbox.json` 会阻止重启：** JSON 语法或字段错误会显示在 **Space 设置 → Sandbox** 中，并阻止新容器创建，直到修复该文件或在 Space 设置/CLI 中同时显式覆盖 `image` 与 `spec`。
- **启动脚本权限与安全边界：** `.cohub/setup.sh` 以 Sandbox 用户身份运行并可修改 `/workspace`，包括来自已挂载 Mod 的脚本（即使 `/mods/<slug>` 本身只读）。请只导入可信仓库并挂载可信 Mod。旧路径 `.agents/setup.sh` 会被直接忽略。
- **Mod 偏好未保存不生效：** 修改 Mod Space 中的 `.cohub/sandbox.json` 后，必须先在该 Mod Space 中创建 Save，下游 Space 重启时才会读取到更新。

## 下一步

- [Saves](/zh/docs/workspace/saves) —— 创建不可变快照、查看 Diff 与分叉新 Space
- [Spaces](/zh/docs/workspace/spaces) —— 管理 Space 设置、Home Space 与挂载 Mods
- [Chats](/zh/docs/workspace/chats) —— 在同一工作区中与 Agent 协作
- [本地 Runtime](/zh/docs/workspace/local-runtime) —— 绑定本地目录并同步本地 Harness
- [屏幕与显示](/zh/docs/workspace/displays) —— 截屏、读取元素树与操作共享屏幕
- [Apps](/zh/docs/create/apps) —— 从单个文件、静态目录或监听端口发布 App
- [CLI](/zh/docs/developers/cli) —— 完整命令参考与目标 Space 解析规则
