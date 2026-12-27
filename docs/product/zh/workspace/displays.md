---
title: 屏幕与显示
description: 在 Cohub Space 中共享 Android 手机、本机桌面或云端 Sandbox 虚拟屏幕，通过 WebRTC 实时查看、读取控件树、用 CLI 执行界面操作、在敏感步骤交由人接手并录制回放。
seoDescription: 在 Cohub Space 中共享 Android、本机桌面或云端 Sandbox 虚拟屏幕，通过 WebRTC 实时观看、读取控件树、用 cohub spaces displays 操控界面、在敏感步骤交给人处理并录制与回放操作过程。
---

这页说明如何把 Android 手机屏幕、本机电脑桌面或云端 Sandbox 虚拟屏幕共享到 Cohub Space，让协作者和 Agent 通过 WebRTC 实时观看画面、读取无障碍控件树、通过 CLI 操作应用、在登录或支付等敏感步骤交由人接手，以及录制和回放整个操作过程。

## 三种屏幕来源

Space 可以接入来自三种运行环境的实时屏幕。视频流经由 WebRTC（DTLS-SRTP 端到端加密）传输，默认通过 STUN 点对点直连，配置 TURN 时经由中继转发。

| 屏幕来源 | 开启方式 | 实时查看与交互 | 后台 / 虚拟屏幕 |
| --- | --- | --- | --- |
| **Android 手机（已开启手机操作）** | Space 的 Runtime 菜单 → **设置手机操作**（Android 14+ 一次性配对） | 共享手机屏幕时无需每次弹窗授权；可注入触摸、按键与无障碍操作 | 支持——`cohub spaces displays start` 会创建独立的 **Agent 的屏幕**，不影响你正常使用手机 |
| **Android 手机（未开启手机操作）** | Space 的 Runtime 菜单 → **共享屏幕** | 每次共享都会请求全屏录制授权；通过 Android 无障碍服务执行输入 | 不支持——仅限手机当前屏幕，不能拉起应用或粘贴剪贴板 |
| **本机桌面** | `cohub runtime up --display`（有屏幕时默认 `auto`）或 `--display xvfb:1920x1080`；也可在桌面端随时开关 | 串流主显示器（macOS / Windows）或桌面会话（Linux：X11、niri、Sway、Hyprland） | Linux 或无显示器主机可通过 `xvfb[:WIDTHxHEIGHT]`（默认 `1280x800`）提供虚拟屏幕 |
| **云端 Sandbox** | Space 顶栏屏幕按钮 → **启动虚拟屏幕**，或运行 `cohub spaces displays start` | 按需启动 Xvfb 虚拟屏幕（默认 `1280x800`）并挂载 AT-SPI 无障碍总线 | 支持——未启动时不占资源，启动后再运行的图形程序会自动继承 `DISPLAY` |

### Android 手机

- **手机操作（Android 14+）：** 在 Space 的 Runtime 菜单里选择 **设置手机操作**。配对需要通知权限（Android 17 还需本地网络权限）并连上 Wi-Fi，以便 Cohub 通过 mDNS 发现「无线调试」里的**使用配对码配对设备**弹窗。配对完成后，辅助进程会授予 `WRITE_SECURE_SETTINGS`、开启 Cohub 无障碍服务并豁免省电限制；之后只要手机在 Wi-Fi 下为 Space 提供服务，Cohub 就会自动拉起辅助进程。
- **Agent 的屏幕：** 运行 `cohub spaces displays start`（或直接 `launch`）会创建一个带独立焦点和键盘的虚拟屏幕（`agent` 屏幕），Agent 在后台操作应用，不打断你刷手机。在 Agent 屏幕上打开的应用会保持静音，直到被切到手机主屏。执行 `cohub spaces displays stop`，或在没有 Agent、观看者和人工操作满 10 分钟后，Agent 屏幕会自动关闭。如果你正在手机主屏使用某个应用，`launch` 会拒绝在 Agent 屏幕上重复打开它。
- **未开启手机操作时：** 没有 Wi-Fi 或未配对无线调试时，依然可以在 Runtime 菜单里选择 **共享屏幕** 并开启无障碍权限。每次共享都需要确认全屏录制授权，且只开放手机主屏（无独立 Agent 屏幕，不支持 `launch` 应用和剪贴板粘贴）。

### 本机桌面

通过 Local Runtime 启动并共享本机屏幕：

```bash
# 自动检测本机屏幕（macOS 主屏、Windows 主显示器、Linux 桌面会话）
cohub runtime up --display

# 在 Linux 上以指定分辨率启动无头虚拟屏幕（需安装 Xvfb）
cohub runtime up --display xvfb:1920x1080

# 启动 Runtime 时显式关闭屏幕共享
cohub runtime up --no-display
```

- **macOS 权限：** 实时查看与截图需要在**系统设置 → 隐私与安全性 → 屏幕录制**中允许运行 Runtime 的终端或应用；交互输入与读取前台窗口控件树还需要在**辅助功能**中授权。授予权限后请重启 Runtime。
- **Linux 无障碍：** 控件树通过 AT-SPI 读取（`AT_SPI_BUS_ADDRESS` 或桌面会话的 `org.a11y.Bus`）。如需让 Agent 读取 Chrome 界面树，启动 Chrome 时需加 `--force-renderer-accessibility`（针对 Sandbox 浏览器内的网页内容，通过 CDP 使用 `agent-browser` 更精准）。
- **视频编码器：** macOS 12.3+ 使用系统原生 ScreenCaptureKit + VideoToolbox；Windows 使用 Media Foundation（Windows N 版本回退到 `ffmpeg`）；其他环境使用 `ffmpeg`（`libx264` / `h264_videotoolbox`）。如果桌面端未安装视频编码器，Agent 仍可正常截图、读取控件树和发送输入，只有实时视频流需要编码器。
- **Linux Wayland：** 支持 niri、Sway、Hyprland 等提供 wlroots 协议的合成器，以及 GNOME。GNOME 会在电脑上询问一次：请允许远程交互，并保持勾选「记住此选择」。它需要 GStreamer 及其 PipeWire 插件和 H.264 编码器（Debian、Ubuntu 上为 `gstreamer1.0-tools`、`-pipewire`、`-plugins-good`、`-plugins-bad` 和 `-plugins-ugly`）。KDE Plasma 走同样的方式，但尚未测试。在 GNOME 上，键盘布局里没有的字符会以粘贴方式输入，终端不接受这种方式。支持截图、实时画面、录像、鼠标和键盘输入；暂不支持控件树。`--display wayland:DP-1` 可共享另一块显示器。远程按键不会触发 niri 自己的快捷键。
- **桌面端快捷开关：** 桌面应用可以在不重启 Runtime 的情况下随时开关屏幕共享（每次开启都会弹窗确认），同一时间只共享给一个 Space。

### 云端 Sandbox 虚拟屏幕

带 Xvfb 的云端 Sandbox 默认不会启动虚拟屏幕，需要时通过 Space 顶栏的屏幕按钮（**启动虚拟屏幕** / **停止虚拟屏幕**）或 CLI 按需启停：

```bash
cohub spaces displays start --size 1280x800
cohub spaces displays stop
```

虚拟屏幕启动后，在 Sandbox 里新启动的程序会自动继承 `DISPLAY`。当镜像内已安装 `dbus-daemon` 与 `at-spi2-core`（标准 Sandbox 镜像默认包含）时，虚拟屏幕还会一并拉起无障碍总线并导出 `AT_SPI_BUS_ADDRESS`、`ACCESSIBILITY_ENABLED=1` 与 `QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1`，让图形应用输出可读取的控件树。

## 权限、接管与交还

### Space 权限分级

| 操作 | 所需权限 | 适用角色 |
| --- | --- | --- |
| 观看实时画面、列出屏幕、截图、读取控件树、列出窗口与应用 | `sandbox.view` | 可查看该 Space Runtime 的成员 |
| 发送键鼠/触摸输入、执行操作计划、启停虚拟屏幕、录屏、中断 Agent、发起交接 | `command.execute` | **Builder** 及以上权限成员，以及 Space 内的 Agent |

如果你的角色仅有查看权限，或宿主机尚未授予系统控制权限（例如 macOS 的辅助功能），查看器会以只读模式打开，并在顶部横幅提示缺少哪项权限。

### 实时状态与人工接管

- **共享指针与 Agent 高亮：** 实时观看时能看到当前谁在查看或操作屏幕，以及平滑移动的协作者光标。Agent 执行计划期间（及结束后的 30 秒内），界面会显示当前步骤的 `label`，并在点击、输入或滚动的位置高亮落点。
- **停止 Agent：** 在网页查看器点击 **停止 Agent**（或在 Android 悬浮指示条点停止），会立即中止正在运行的计划及其所属的 Turn；同一 Turn 后续再发出的操作计划也会被拒绝，直到下一轮 Turn 才能重新操作。
- **人工接手：** 在 Android 上展开悬浮指示条并点击 **我来**，会把 Agent 屏幕上的应用切到手机主屏，同时以 `preempted` 拒绝后续 Agent 计划，直到你点击 **交还**（或在网页端点击 **处理完了，交还**、或停止共享）。直接在设备上手动操作也会抢占控制权，且交还后不会自动续跑被打断的计划。

### 敏感步骤交给用户处理（`handover`）

当 Agent 遇到不该自行操作的步骤——如账号登录、二次验证、支付确认——可以发起人工交接并等待：

```bash
cohub spaces displays handover --reason "请登录账号并完成两步验证"
```

- 交接期间，该屏幕上的 Agent 操作计划会被拒绝（`preempted`），录屏也会自动暂停。
- Android 端悬浮指示条会变为琥珀色并自动展开，同时弹出通知提示点击 **我来**。
- 你在设备上完成操作后，在网页查看器点击 **处理完了，交还**（或在 Android 悬浮条点 **交还**）。
- 命令在交还后返回 `returned`；若共享停止返回 `stopped`，屏幕断开返回 `gone`；超过 `--timeout-ms`（默认 10 分钟即 `600000` 毫秒，最长 12 小时即 `43200000` 毫秒）或轮询调用方断开满 15 秒后返回 `expired`。传入 `--no-wait` 可发出请求后立即返回。

## 查看器控制与录屏回放

在 Space 网页端打开共享屏幕后，可以使用以下查看器功能：

- **直接交互与导航：** 在画面上直接点击、拖拽、滚动和输入（桌面端还会转发悬停、右键和组合快捷键；**粘贴**始终键入观看者本地剪贴板的内容）。移动端可开关 **键盘** / **显示键盘**，需要精准定位指针时可切到 **触控板模式**，点击 **缩放** 可选 **适应屏幕**、**原始大小** 或放大缩小（触控板双指捏合）；**快捷键** 可发送浏览器自己占用的按键（**Ctrl+Alt+Del**、**Alt+Tab**、**Alt+F4**、Win 键；Mac 上为 **⌘⌥Esc**、**⌘⇥**、**⌘Q**）；点击 **全屏** 让画面占满显示器，工具栏几秒后自动收起并可固定，手机上全屏还会自动横屏并保持亮屏（Chrome 和 Edge 全屏时 `Esc` 与系统快捷键也会发给对方，长按 `Esc` 退出）。还可以使用设备声明的系统按键（例如 Android 上的 **返回**、**主屏幕**、**最近任务**）。
- **画质：** 选择网络较慢时优先保留什么。**自动** 兼顾两者；**画质优先** 保持文字清晰，帧率会降低；**速度优先** 保持画面流畅，分辨率会降低。选择会保存在当前设备上。所有观看者共用同一路画面，以最后一次选择为准。机器或 Runtime 升级到支持的版本后才会显示此菜单。
- **连接详情：** 点击顶部实时状态胶囊（**连接详情**），可查看 **通路**（`直连` 或 `中继`）、**延迟**、**画面**分辨率与帧率、**码率**、**抖动缓冲**、**解码**、**丢包**与 **卡顿**，状态圆点在经由中继时显示为黄色。连接中断后查看器会自动重连；短时间内连不上时，会在 Runtime 重新上线、屏幕重新出现、权限补齐或网络恢复时再次自动尝试，也可以随时点击 **重新连接**。
- **手动与自动录屏：**
  - 点击 **录屏**（快捷键 `Alt+Shift+R`，macOS 为 `⌥⇧R`）直接把实时视频流落盘为分片 MP4，不会额外启动第二个编码器；点击 **停止录屏** 结束录制。
  - 开启 **自动录制 Agent 操作** 后，每当 Agent 执行操作计划就会自动开录，并在最后一步计划结束 15 秒后自动停止，相近的多轮计划会合并在一段录像中。
  - **隐私自动暂停：** 当密码框获得焦点、处于交接等待、或人工接手屏幕期间，录屏会自动暂停。
  - **管理录像：** 打开查看器里的 **录像** 面板即可在线播放已保存片段、点击 **保存到文件**（复制到 Space 内的 `recordings/` 目录）或 **删除录像**。
- **机器剪贴板：** 点击 **剪贴板** 查看机器上复制的文本，可一键复制到当前设备；编辑后点击 **发送到机器** 即可把文本写入机器剪贴板，供机器上的应用使用（macOS、Windows，以及安装了 `xclip`/`xsel` 或允许剪贴板访问的桌面门户的 Linux 桌面）。
- **机器指针：** macOS 和 Windows 上，机器会报告指针位置和形状而不再把它画进画面，查看器自己在对应位置按对应形状绘制，网络较慢时也能跟得平滑清楚。
- **在 Chat 中回放：** Chat 里对屏幕执行过操作的命令行调用会显示 **回放** 按钮，打开后可按步骤标记回放对应录像并叠加 Agent 指针轨迹（若当时未录屏，则会按步翻看每步留存的截图）。

## CLI 工作流（`cohub spaces displays`）

所有交互子命令都会经由设备端计划执行器（`act`）运行，返回每一步的结果状态（`none`、`changed` 或 `navigated`）及动作后的界面信息；当控件树信息稀疏或显式传入 `--screenshot` 时，会自动附带截图。

### 查看屏幕、窗口与可启动应用

```bash
# 列出当前共享的屏幕、支持的能力与在线观看者
cohub spaces displays ls

# 启停手机 Agent 屏幕或 Sandbox 虚拟屏幕
cohub spaces displays start --size 1280x800
cohub spaces displays stop

# 列出桌面窗口（从前到后）或可启动应用
cohub spaces displays windows
cohub spaces displays apps
```

### 只读查看画面与控件树

```bash
# 按 act 相同的格式读取当前屏幕状态（支持 --until-* 等待和 --screenshot）
cohub spaces displays look --screenshot

# 保存截图（默认写入 .cache/cohub/displays/，仅保留最新 20 张）
cohub spaces displays capture --max-size 1280

# 读取无障碍控件树（默认精简模式；加 --full 返回完整嵌套树）
cohub spaces displays tree --max 300
cohub spaces displays tree --full
```

在 `look`、`capture`、`tree` 或任意交互命令中传入 `-w <window-id>`（来自 `windows`），可以把截图、控件树和像素坐标限定到桌面的单个窗口。

### 操控控件与执行多步计划

优先通过 `--name` 和 `--role`（或 `tree` 返回的控件引用如 `e3.12`）定位元素，尽量少用裸坐标。控件引用绑定在对应快照上，控件移动或变化后会拒绝执行；若使用像素坐标，则以最近一次截图（或 `--size WxH`）的像素为准。

```bash
# 按应用 ID 启动应用，或打开链接 / 系统设置页
cohub spaces displays launch com.android.settings
cohub spaces displays open "https://example.com"

# 按名称点击（加 --scroll 自动滚动查找）、双击坐标或长按
cohub spaces displays tap --name "Wi-Fi" --label "打开 Wi-Fi 设置"
cohub spaces displays tap --name "Ada" --scroll
cohub spaces displays tap 300 200 --count 2
cohub spaces displays long-press --name "Draft" --duration 800

# 向指定输入框输入、发送按键或快捷键、滚动、滑动、按系统键或等待
cohub spaces displays type "hello" --name "Message" --role textField
cohub spaces displays key Control+a
cohub spaces displays key Enter
cohub spaces displays scroll down
cohub spaces displays swipe 500 1400 500 400
cohub spaces displays press back
cohub spaces displays wait --until-gone "Loading" --timeout-ms 8000
```

`press` 支持的系统按键为 `back`、`home`、`recents`、`notifications`、`quickSettings`、`lock`（仅目标屏幕实际支持的按键会生效）。

要在一次往返里在设备端顺序执行最多 32 步动作——并在遇到第一个异常画面时立即停下汇报——使用 `act`：

```bash
echo '[{"type":"tap","name":"Search"},{"type":"type","text":"Ada"},{"type":"key","key":"Enter","until":{"gone":"Loading"}}]' \
  | cohub spaces displays act --label "搜索联系人"
```

### 通过 CLI 录屏

录像保存在 Space 工作目录的 `.cache/cohub/displays/recordings/<id>/` 下（包含 `meta.json` 与 `000.mp4`，分辨率变化时会自动切分新文件）：

```bash
# 手动开始或停止录屏
cohub spaces displays record start
cohub spaces displays record stop

# 开启或关闭 Agent 操作自动录屏（最后一次计划结束后 15 秒自动停止）
cohub spaces displays record start --auto
cohub spaces displays record stop --auto

# 列出 Space 中的录像（最新在前）
cohub spaces displays record ls
```

### 子命令速查

| 子命令 | 用途 | 常用参数 |
| --- | --- | --- |
| `ls` | 列出活跃屏幕、能力与观看者 | `--json` |
| `start` / `stop` | 启停手机 Agent 屏幕或 Sandbox 虚拟屏幕 | `--size <WxH>`、`--json` |
| `capture` | 保存截图（默认 `.cache/cohub/displays/`） | `-d`、`-w`、`-o`、`--max-size`、`--json` |
| `tree` | 读取无障碍控件树（`e<snap>.<idx>` 引用、角色、位置） | `-d`、`-w`、`--max`、`--full`、`--json` |
| `windows` | 按前后顺序列出桌面窗口 | `-d`、`--json` |
| `apps` | 列出该屏幕可启动的应用 | `-d`、`--json` |
| `look` | 在不执行操作的前提下读取屏幕状态 | `-d`、`-w`、`--screenshot`、`--tree`、`--until-*` |
| `launch` / `open` | 按 ID 启动应用，或打开链接/设置页 | `-d`、`--until-*`、`--label`、`--screenshot` |
| `tap` / `long-press` | 点击或长按控件（`--name`、引用）或 `x y` 坐标 | `--name`、`--role`、`--nth`、`--scroll`、`--count`、`--button`、`--duration` |
| `swipe` / `scroll` | 两点滑动，或按 `up`/`down`/`left`/`right` 滚动 | `-d`、`-w`、`--size`、`--until-*`、`--label` |
| `type` / `key` / `press` | 输入文本、发送按键/快捷键，或按系统键 | `--name`、`--role`、`--nth`、`--scroll`、`--until-*` |
| `wait` | 按 `--ms` 暂停，或等待 `--until-text`/`--until-gone`/`--until-app`/`--until-stable` | `--ms`、`--timeout-ms`、`--until-*` |
| `handover` | 暂停自动化并请人处理敏感步骤 | `--reason`、`--timeout-ms`、`--no-wait`、`--json` |
| `act` | 在设备端执行最多 32 步的 JSON 操作计划 | `--actions`、stdin、`-d`、`-w`、`--label`、`--screenshot` |
| `record start` / `stop` / `ls` | 管理手动录屏或 `--auto` 自动录屏 | `-d`、`--auto`、`--json` |

## 边界与常见报错

- **`sandbox_offline`（503）：** 为 Space 提供服务的设备或云端 Sandbox 当前离线。请重新连接本地 Runtime，或通过一次 Chat 唤醒云端 Sandbox（也可在 Space 设置中恢复）。
- **`display_not_found`（404）/ `display_unavailable`（409）：** 当前没有共享中的屏幕。请在电脑运行 `cohub runtime up --display`，在 Android 选择 **共享屏幕**，或运行 `cohub spaces displays start` 启动虚拟/Agent 屏幕。
- **`display_preempted`（409）：** 有人接管了屏幕、点击了 **停止 Agent**，或仍处于 `handover` 等待中。等对方点击 **处理完了，交还**（若刚被中断则需发起新 Turn）后再继续。
- **`display_busy`（429）：** 屏幕观看人数已满，或另一条操作计划占用超过 5 秒排队等待时间。同一块屏幕同一时间只运行一条计划（单条计划上限 90 秒）。
- **`display_unsupported`（501）：** 运行中的 `sandboxd` 版本过旧，不支持屏幕或虚拟屏幕。请在 Space 设置中重启/恢复云端 Sandbox，或在本地设备上更新 Cohub。
- **macOS 缺少屏幕录制或辅助功能权限：** 未开启屏幕录制时查看器会提示 **未允许屏幕录制**；未开启辅助功能时屏幕会降级为只读模式。请在**系统设置 → 隐私与安全性**中为 Cohub 或运行 Runtime 的终端授权并重启 Runtime。
- **Android Wi-Fi 与前台应用限制：** 启动手机操作依赖 Android 无线调试，必须在 Wi-Fi 下运行（否则报 `wifi_off`）。在 Agent 屏幕上调用 `launch` 时，会拒绝打开手机主屏当前正在前台运行的应用。
- **Linux 缺少 AT-SPI 总线：** 无法访问 AT-SPI 时不能读取控件树，且录屏无法自动识别密码框焦点以触发隐私暂停。
- **被遮挡的桌面窗口：** 传入 `--window <id>` 可以截取并读取被其他窗口遮住的窗口，但键鼠输入始终作用在屏幕最前方可见表面。
- **缓存保留与存档范围：** 截图存放在 `.cache/cohub/displays/`（最多保留最新 20 张），录像存放在 `.cache/cohub/displays/recordings/`（单段最长 2 小时、单 Space 总容量上限 2 GB，磁盘剩余空间低于 1 GB 时自动停止），均位于 Git 和 Saves 之外。需要长期保留的录像请在查看器中点击 **保存到文件** 复制到 Space 文件里。

## 下一步

- [本地 Runtime](/zh/docs/workspace/local-runtime) — 连接电脑或 Android 设备并管理 `cohub runtime up`
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 了解 `/workspace` 文件持久化与云端 Sandbox 生命周期
- [Spaces](/zh/docs/workspace/spaces) — 管理 Space 角色、权限与协作者
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令参考与登录配置
