---
title: 本地 Runtime
description: 把本机目录与本地编程代理（Harness）连接到 Cohub Space，管理后台生命周期、原生会话同步、审批模式与本机直连。
seoDescription: 用 cohub runtime up 将本机目录与 Pi、Codex、Claude Code、WorkBuddy、Cursor、Antigravity 等本地 Harness 接入 Cohub Space，管理后台生命周期、原生会话同步、审批模式、本机直连与桌面和 Android 设备连接。
---

这页说明如何把你电脑或手机上的本地目录和本地编程代理（Harness）接到 Cohub Space，替代云端 Sandbox 运行：如何用 `cohub runtime up` 绑定目录和后台托管、选择本地 Harness 与审批模式、同步和导入原生终端会话、使用本机直连，以及处理常见边界与报错。

## 本地 Runtime 与云端 Sandbox 的区别

每个 Space 同一时间最多只有**一个活跃的本地 Runtime 连接**。Space 里的协作者选择的是 **Harness**，而不是某台具体机器。

| 维度 | 本地 Runtime | 云端 Sandbox |
| --- | --- | --- |
| 工作区文件 | 本机磁盘上的绑定目录（由 `sandboxd` 桥接） | 云端持久化 `/workspace` 卷 |
| 执行身份 | 本机操作系统用户（Windows 禁止管理员终端） | 隔离的云端容器用户 |
| 可用 Harness | 内置 `cohub` Harness，以及本机已安装的 Harness（`pi`、`codex`、`claude`、`workbuddy`、`cursor`、`antigravity`） | 内置 `cohub` Harness |
| `.cohub/sandbox.json`（镜像、算力规格） | 不生效 | 在创建、恢复或重启时生效 |
| `.cohub/setup.sh` 启动脚本 | **永不自动执行**（含用户与 Mod 的脚本） | 每个新 Sandbox 进程启动时自动执行 |
| 休眠策略（`--auto-destroy`、`--idle-ttl`） | 由本机 Runtime 进程控制 | 由云端 Sandbox 生命周期控制 |

## 启动并绑定目录（`cohub runtime up`）

在电脑上运行前需要：

- Node.js 24 或更新版本，且已登录 CLI（`cohub auth login`）。
- Windows 上还需安装 Git for Windows（或把 `COHUB_BASH` 指向 `bash.exe`），并从**非管理员终端**启动。Space 协作者会以当前系统用户身份执行命令，因此管理员终端会被拒绝。

进入要连接的目录（或显式传入 `[dir]`）运行：

```bash
cohub auth login
cd ./my-project
cohub runtime up
```

### 目录绑定与复用

省略 `--space` 时，`cohub runtime up` 会按规范目录路径、当前账号与 API 环境把绑定记录保存在 `~/.config/cohub/runtime-spaces.json`：

- **首次启动：** 提示创建并命名一个新的本地 Space，随后写入绑定。
- **再次启动：** 默认优先复用已绑定的 Space。
- **显式新建 Space：** 传入 `-n` / `--new`（配合 `--name <name>` 指定名称）。注意 `-n` 是 `--new` 的布尔简写，不是 `--name`。
- **指定已有 Space：** 传入 `-s <space>` / `--space <space>`（Space ID、自有 slug 或 `username/slug`）或设置 `COHUB_SPACE_ID`，会覆盖并更新当前目录的绑定。
- **子目录解析：** 在子目录中运行其他 CLI 命令时，会像 Git 一样向上查找最近的已绑定目录（内层绑定优先于外层）；`cohub runtime up` 本身只绑定传入的那个精确目录。

```bash
# 后台运行（脱离当前终端，仍由监督器托管）
cohub runtime up -d

# 显式新建一个 Space 并命名
cohub runtime up -n --name project-next

# 把当前目录显式绑定到指定 Space 并启用 codex
cohub runtime up --space <space-id> --harness codex

# 非交互启动：接受默认值及本地执行、原生同步与屏幕共享确认
cohub runtime up -d --yes
```

### 后台模式（`-d`）与退出码

前台模式与后台模式（`-d` / `--detach`）共用同一个监督器，同时维护 Harness 连接与 `sandboxd` 文件桥；两条连接都成功后才进入 `ready`。

- **退出码 `0`：** 后台 Runtime 已就绪，并输出 Space 链接、目录、PID 与诊断日志路径。
- **退出码 `2`：** 30 秒内尚未就绪，命令如实输出当前的 `starting` 或 `reconnecting` 状态并退出，后台进程仍会按退避策略持续重试。
- **退出码 `1`：** 启动失败（如参数非法、权限不足或租约冲突）。

其他启动行为：

- **后台无感升级：** 后台 Runtime 检测到新版 CLI 安装（除非设置 `COHUB_CLI_AUTO_UPDATE=0`），或收到新版 `cohub runtime up` / 桌面应用的升级请求时，会等待空闲（无进行中的 Turn、原生运行、历史导入、文件桥命令、未确认结果或按需屏幕共享），拉起新版本监督器就绪后再交接同一个 Runtime ID，Space 不会掉线。前台 Runtime 不会被自动替换。
- **屏幕共享参数：** 传 `--display [screen]` 可共享电脑屏幕（支持 macOS、Windows 和 X11 环境的 Linux；未传 `--yes` 时会先询问），或在无界面 Linux 上用 `--display xvfb[:WIDTHxHEIGHT]` 启动虚拟屏；传 `--no-display` 可关闭并跳过确认。
- **自带 `cohub` 到 `PATH`：** Runtime 会把自己的 CLI 启动器（`~/.cache/cohub/cli/<hash>/cohub`）追加到 `PATH` 末尾，确保工具总能调用 `cohub`，同时不覆盖本机 `PATH` 中原本排在前面的 `cohub`。

## 本地 Harness、审批模式与 Fast 档位

本地 Harness 需先在本机自行安装并完成登录。除了内置的 `cohub` Harness 外，本地 Runtime 支持六个本地 Harness：

| `--harness` 取值 | 产品 | 默认可执行文件 | 支持只读隔离 | 路径覆盖参数 |
| --- | --- | --- | --- | --- |
| `pi` | Pi | `pi` | 否 | `--pi <path>` |
| `codex` | Codex | `codex` | 是 | `--codex <path>` |
| `claude` | Claude Code | `claude` | 是 | `--claude <path>` |
| `workbuddy` | WorkBuddy | `codebuddy` | 是 | `--workbuddy <path>` |
| `cursor` | Cursor | `cursor-agent` | 否 | `--cursor <path>` |
| `antigravity` | Antigravity | `agy` | 是 | `--antigravity <path>` |

- **自动发现（默认）：** 不传 `--harness` 时，启动阶段会扫描 `PATH`（以及显式传入的 `--<harness> <path>`）上所有已安装的 Harness；启动检查失败的会告警并跳过。若没有任何可用的本地 Harness，Runtime 仍会以“纯目录模式”服务该文件夹：Turn 由内置 `cohub` Harness 执行，工具经文件桥读写本机目录。
- **显式指定：** 传入 `--harness`（可重复或逗号分隔，如 `--harness pi --harness codex`）时，所请求的 Harness 必须全部通过启动检查；运行 Turn 时绝不会静默切换到其他 Harness。

### 发送 prompt、审批模式与 Fast 档位

可以在 Web 输入框选择 Harness，或使用 `cohub prompt` 指定：

```bash
cohub prompt "运行测试并修复失败的断言" --harness codex
cohub prompt "审查鉴权改动" --harness claude --approval-mode read_only
cohub prompt "重构解析器" --harness codex --service-tier priority
```

**审批模式（`--approval-mode <inherit|auto|full_access|read_only>`）：** 在 Codex（app-server 0.162.1+）、支持 `--permission-prompt-tool stdio` 的 Claude Code 以及 Antigravity 上可用，可在 Web 输入框的 Harness 菜单或 CLI 中指定。WorkBuddy 不提供审批模式。

| 模式 | 界面名称 | Codex 行为 | Claude Code 行为 |
| --- | --- | --- | --- |
| `inherit` | 沿用本机设置 | 读取本机 Codex 默认配置（含 profile 与 requirements） | 不传 `--permission-mode`，沿用本机设置 |
| `auto` | 自动审批 | `workspace-write`、`on-request`，提权请求由 Codex `auto_review` 审核 | `--permission-mode auto` |
| `full_access` | 完全访问 | `danger-full-access`、`never` | `--permission-mode bypassPermissions`（root 用户下 Claude Code 会拒绝） |
| `read_only` | 只读 | `read-only`、`on-request` | `plan` 模式，仅允许 Read、Glob、Grep 且禁用 MCP 服务器 |

- Codex 或 Claude Code 在 Cohub Turn 中请求执行命令或修改文件时，Web 输入框会出现审批卡片（允许 / 本对话内都允许 / 拒绝）。操作需要 `session.prompt.fullaccess` 权限；30 分钟无人响应会自动拒绝，Cohub 自身从不替人自动放行提权。
- **Fast 档位（`--service-tier priority`）：** 当 Codex 模型目录声明了 `priority` 档位时，输入框会在思考深度旁显示 **Fast** 开关。该开关仅对当前 Turn 生效，不影响后续 Turn 或本地终端配置。

### 使用 MCP 查阅公开文档

Cohub 的本地 Codex Harness 可以使用 Local Runtime 所在设备上为 Codex 配置的 MCP 服务器。请在连接到该 Runtime 的私有 Space 中新建 Chat 进行查阅。

如果已在 Codex 中使用 Parallel，请保留现有配置。若要匿名试用，请将以下内容添加到[本地 Codex 配置](https://developers.openai.com/codex/mcp)，让该服务器只提供搜索和网页抓取工具。

```toml
[mcp_servers.parallel]
url = "https://mcp.parallel.ai/mcp"
enabled_tools = ["web_search", "web_fetch"]
```

在 Chat 输入框中选择 Codex，在 Harness 菜单中选择**只读**，然后发送下方示例中的提示。如果使用 CLI，请将 `SPACE_ID` 替换为已连接的 Space ID。

```bash
cohub -s SPACE_ID prompt --harness codex --read-only --wait \
  '使用 Parallel MCP 查找并阅读 pathlib.Path.read_text 的 Python 官方文档。说明编码参数的行为并附上来源链接。工具不可用时请说明。'
```

Parallel 会收到传给其工具的搜索词、查阅要求和 URL。请仅在提示和工具参数中使用公开资料。工具不可用时，确认 Chat 使用的是本地 Codex，并在运行 Local Runtime 的设备上执行 `codex mcp list` 检查配置。

### Harness 命令与用量额度

- **命令：** 在输入框输入 `/`，会在 Cohub 模板与技能旁列出当前 Harness 自己的命令。Claude Code 列出自定义命令、技能，以及内置命令 `/usage`、`/context`、`/init`、`/security-review`、`/simplify`，其他内置命令仍可手动输入；Pi 列出提示模板与技能；Cursor 列出它从 `.cursor/commands`、`.claude/commands` 加载的命令文件；Codex 列出技能，选中后插入 `$name`。命令作为普通 Turn 执行：输出就是回复，后续 Turn 和其他 Harness 都会像普通消息一样看到它。与 Cohub 模板或技能重名时以 Cohub 的为准。
- **不支持的命令：** 会绕过 Cohub 改变会话的命令，例如 Claude Code 的 `/clear`、`/compact`、`/model`、`/resume`、`/rewind`，Pi 扩展命令，以及 Antigravity 的 `/usage`、`/model`，会在开始前直接失败，并提示到 Harness 中运行。新建对话、切换模型请使用输入框自带的控件。
- **用量额度：** Harness 菜单会显示订阅的各个额度窗口（例如 5 小时、7 天）的百分比和重置时间。Claude Code 与 Codex 在 Turn 运行时上报，Pi 在使用 Claude 订阅时上报。最近一次结果在 Runtime 重启后保留，`cohub runtime status` 也会输出。Cursor、WorkBuddy、Antigravity 不提供额度窗口。

## 原生会话同步与历史导入

每个本地 Harness 都会增量监听本机原生会话目录，把终端里的对话同步到绑定的 Space（由服务端账本去重，绝不删除本地原生文件）。子 Agent 线程会同步为关联到父 Turn 的独立 Chat。

不同 Harness 的实时控制能力：

- **Pi：** 执行 `cohub runtime attach`（或在 `runtime up` 首次确认时同意）安装 `~/.pi/agent/extensions/cohub.js`。加载扩展后（已有 Pi 会话执行 `/reload`），Web 端可实时预览终端 Turn、停止运行并向终端会话继续发消息。未装扩展时只读同步。
- **Codex（0.156+）：** 经同意后，`runtime up` 会使用 Codex 共享 app-server（`codex app-server daemon start`），让终端 `codex` 与 Web 共同驱动同一条实时线程。`detach` 与 `down` 不会停止该共享服务（需要时可手动执行 `codex app-server daemon stop`）。在 Windows 上，Node 无法连接 Codex 的 AF_UNIX 套接字，因此终端 Codex 会话只读同步。
- **Claude Code、WorkBuddy、Cursor、Antigravity：** 终端会话只读同步，Web 端无法直接停止在终端发起的 Turn。

暂停同步或补导入早期会话：

```bash
# 安装 Pi 扩展以启用双向实时控制
cohub runtime attach --harness pi

# 暂停原生同步（保留 Space 数据与本地文件）
cohub runtime detach
cohub runtime detach --harness codex

# 预览并按从新到旧顺序导入早期本地会话
cohub runtime import --dry-run
cohub runtime import --harness claude --concurrency 4
```

`cohub runtime import [dir]` 支持 `--harness <name>`、`--session <id>`、`--concurrency <1-8>`（默认 `4`）、`--dry-run`、`-y` / `--yes` 与 `--json`。随时可用 Ctrl-C 暂停，再次运行会自动跳过服务端已入库的记录继续导入。

## 管理 Runtime 生命周期

```bash
# 查看本地监督器、本机直连、服务端连接、归档队列、屏幕与原生同步状态
cohub runtime status

# 持续查看警告与错误日志
cohub runtime logs --level warn -f

# 刷新运行中本地 Harness 的模型目录
cohub runtime refresh-models codex

# 停止本机 Runtime（保留 Space、绑定与本地原生文件）
cohub runtime down

# 查看当前 CLI、PATH 上的 cohub 以及运行中 Runtime 的版本
cohub version
```

- **`cohub runtime status`：** 服务端不可达时仍可读取本地进程状态；本机直连就绪时会显示 `Direct`，同时展示本地待上传/失败归档数与原生同步状态。
- **`cohub runtime logs`：** 读取 `~/.local/state/cohub/runtime/<space-id>/diagnostics` 中的结构化事件，支持 `-l <count>`（默认 `100`）、`--level <debug|info|warn|error>`（默认 `info`）、`-f` / `--follow` 与 `--json`。
- **`cohub runtime down`：** 通过受鉴权的本机 IPC 停止进程。存在未确认执行时会拒绝停止，传入 `-y` / `--yes` 可强制结束本地进程（但不会代替服务端对未决 Turn 的停止确认）。
- **`cohub runtime refresh-models <harness>`：** 向在线 Runtime 请求重新探测指定 Harness（`pi`、`codex`、`claude`、`workbuddy`、`cursor`、`antigravity`）的模型目录。

## 本机直连、桌面应用与 Android

### 本机直连（`COHUB_NO_DIRECT=1`）

当你的 CLI 或桌面端运行在提供该 Space 的同一台机器上时，文件操作（`cohub spaces files`）和屏幕操作（`cohub spaces displays`）会使用每个 `sandboxd` 进程独立生成的令牌，直接访问本机回环地址（`127.0.0.1`）随机端口，跳过 API 与中继。

- 只有已登录的 Space 本人会走直连；带作用域的执行令牌（`COHUB_EXECUTION_TOKEN`）、App 会话或设置了 `COHUB_NO_DIRECT=1` 时，请求全部走 API 以执行权限校验。
- 进程执行与 WebRTC 观看会话始终走 Cohub 管线。
- 请求未送达 `sandboxd`（如端口被拒）时自动回退到 API；已送达的写操作绝不重试，避免重复写入。

### 桌面应用（macOS、Windows、Linux）

桌面应用通过内置 CLI 以标准 `cohub runtime up -d` 方式连接文件夹，并与终端 CLI 共享登录会话：

- 在桌面应用中连接的文件夹，在终端里同样可用 `cohub runtime status`、`logs`、`down` 管理；终端启动的 Runtime 也会显示在桌面应用中。
- 未断开的文件夹会在桌面应用下次启动时自动重连（在任何地方执行 `cohub runtime down` 均视为断开）。退出桌面应用不会停止已启动的 Runtime；在应用内退出登录会停止该账号下的所有 Runtime，并保留文件夹绑定到下次登录。
- 本地 Runtime 处理请求或执行 Harness Turn 期间，`sandboxd` 会阻止系统因闲置而休眠（任务结束 5 分钟后释放；屏幕仍可熄灭，合盖仍会休眠），可在**设置 → 通用**中关闭。

### Android 设备 Runtime

Android 应用使用同一套 Runtime 中继与 `sandboxd` 文件桥共享手机文件夹：

- 可绑定任意可读目录（排除系统私有的 `Android/data` 与 `Android/obb`），所有已启用绑定在前台服务中同时运行。
- Android 绑定不声明本地 Harness（`harnesses: []`），Turn 在云端内置 `cohub` Harness 上运行，文件与命令经文件桥到达手机目录。
- Shell 命令以应用身份通过 `sh` 执行，APK 自带的 `cohub` CLI 与 arm64 Node 会自动加入 `PATH`。

## 边界与常见错误

- **每个 Space 只能有一个活跃本地 Runtime：** 不能由另一台机器或另一个目录直接抢占运行中的 Runtime。改绑前先在原机器执行 `cohub runtime down`。
- **`.cohub/setup.sh` 和 `.cohub/sandbox.json` 未生效：** 本地 Runtime 不会自动执行 `.cohub/setup.sh`，也忽略云端镜像与算力规格配置，请在本地自行运行环境初始化命令。
- **`-n` 建了新 Space 而不是设置名字：** `-n` 是 `--new` 的简写，设置名称请用 `--name <name>`。
- **`cohub runtime up -d` 返回退出码 `2`：** 后台监督器在 30 秒内尚未就绪，但仍在后台持续重试。运行 `cohub runtime status` 和 `cohub runtime logs --level warn` 查看原因。
- **`cohub runtime down` 拒绝停止：** 存在未确认的本地执行结果。等待重连对账完成，或用 `cohub runtime down --yes` 强制停掉本地进程（服务端未决 Turn 仍需在 Web 端显式确认停止）。
- **`pi` 或 `cursor` 拒绝只读 prompt：** 这两个 Harness 无法强制只读隔离；需要只读执行时改用 `cohub`、`codex`、`claude`、`workbuddy` 或 `antigravity`。
- **`status` 或 `logs` 报错找不到目标 Space：** 这两个命令只认当前目录绑定或 `-s <space>`，不会静默回退到 Home Space。
- **移动或替换了已绑定的根目录：** 文件监控会进入降级状态，需要在新目录路径上重启本地 Runtime。
- **Windows 拒绝启动或 Codex 只能只读同步：** 务必在非管理员终端启动并安装 Git for Windows（或配置 `COHUB_BASH`）；Windows 上 Node 无法访问 Codex 的 AF_UNIX 套接字，终端 Codex 对话会降级为只读同步。

## 下一步

- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 工作区文件命令、云端 Sandbox 算力规格、镜像与 `.cohub/setup.sh`
- [Chats](/zh/docs/workspace/chats) —— 发送 prompt、引导或中止运行中的 Turn 以及切换模型
- [Spaces](/zh/docs/workspace/spaces) —— 配置 Space 访问权限、Home Space 与挂载 Mods
- [CLI](/zh/docs/developers/cli) —— 完整命令参考、登录鉴权与目标 Space 解析规则
