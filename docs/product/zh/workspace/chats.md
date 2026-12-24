---
title: Chats
description: 在 Cohub Chat 中选择模型与运行时选项，使用右侧 5 个标签页，控制排队 follow-up、引导与停止，配置语音朗读、对话归档与快捷键。
seoDescription: 在 Cohub Chat 中与 Agent 协作：配置模型、Thinking level、上下文窗口、只读与本地 Harness，使用右侧 5 个标签页、排队 follow-up 与引导/停止/分叉控制、语音朗读、全员归档、cohub prompt 命令与完整快捷键。
---

本页说明如何在 Chat 中发送提示并配置运行参数，右侧 5 个标签页各自展示什么内容，排队 follow-up、引导（Steer）、停止（Stop）、语音朗读与归档如何运作，以及对应的快捷键和 CLI 命令。

## 运行一个 Chat

每个 Chat 都是 Space 内按回合（Turn）推进的对话线程（在 CLI 与 API 中称为 `session`）。发送提示后会启动一个 **Turn**，流式输出 Agent 回复和工具调用，直至该回合结束。

### 输入框与模型配置

- **模型选择器：** 按 `⌘ Shift M` / `Ctrl Shift M`（或点击选择器）切换平台模型、Home Space `.cohub/models.json` 中配置的自定义 Provider，或 BYOK / 共享的 ChatGPT（Codex）订阅（`<username>/<name>`）。
- **Thinking level：** 在输入框选择思考深度，或通过 CLI 参数 `--thinking-level <off|minimal|low|medium|high|xhigh|max|ultra>` 指定。
- **Context window（上下文窗口）：** 生效优先级为 `platform < mod < user < prompt`，上限不超过平台值。Web 端会在消息 token 用量中显示当前上下文窗口；如需从某条提示起固定会话窗口，使用 CLI 参数 `--context-window <tokens>`（或在 `.cohub/models.json` 中按模型覆盖）。
- **发送前压缩（Compact first）：** 长会话的 prompt 缓存过期时，Web 端默认在下一条消息发送前压缩上下文，并显示提示，可点 **直接发送** 跳过本次压缩；CLI 对应参数为 `--compact-first`。
- **对话模式（Chat）：** 输入 `:chat`（或在模式菜单中选择 **对话**）即可直接与模型对话：该回合在 Cohub 上运行，不带工具，使用对话自己的**系统提示词**，而不是 Agent 的。可以在输入框中添加、从文件面板拖入 `.md`/`.markdown`/`.txt`/`.prompt` 文件，或把文本附件用作系统提示词。它作为一条独立消息保存在你发送的消息之前，对之后的对话消息持续生效，直到你更换它。随时输入 `:agent` 切回：Agent 能看到对话历史，每条系统提示词作为上下文出现在设置它的位置。CLI 中使用 `--chat`，可选 `--system-prompt <path>`、`--temperature` 和 `--max-tokens`；后两个参数原样传给模型，开启思考时部分模型会忽略或拒绝 `--temperature`，思考也计入 `--max-tokens`。`--system-message <text>` 添加一条只对本轮生效的 system 消息：它跟在你的消息之后，不写入对话历史，也不影响之前对话的提示词缓存，所以每轮变化的状态应该放在这里，而不是改系统提示词。
- **只读模式（Read-only）：** 通过 `cohub prompt --read-only` 以 `accessMode: "read_only"` 运行云端 Cohub 回合，将 Agent 限制在只读检查工具（`read`、`ls`、`find`、`grep`）。（Web 端 Cohub 对话以 `full_access` 发送；本地 Harness 对话则在界面提供包含 `read_only` 的审批模式。）
- **本地 Harness：** Space 接入[本地 Runtime](/zh/docs/workspace/local-runtime) 后，可从默认云端 `cohub` 切换为本地 Harness（`pi`、`codex`、`claude`、`workbuddy`、`cursor`、`antigravity`），并在 Web 端或 CLI 中设置 `--harness`、`--approval-mode <inherit|auto|full_access|read_only>` 与 `--service-tier <tier>`（如 Codex Fast 的 `priority`）。
- **继续对话：** 向已有 Chat 发送提示时，未指定的部分与 Web 端一致地沿用：先沿用上一轮的 Harness，再沿用该 Harness 上次的模型、Thinking level、服务档位和审批模式。CLI、API、渠道消息和定时提示都遵循这一规则。沿用的模型已不再提供时改用默认模型；显式指定的模型不可用则直接报错。

```bash
cohub -s <space> prompt "检查 src/auth.ts 是否存在 token 泄漏" --read-only --thinking-level high --wait
cohub -s <space> prompt --session <sessionId> "压缩后继续排查" --compact-first --context-window 128000 --stream
cohub -s <space> prompt --harness codex --approval-mode read_only --service-tier priority "运行单元测试" --wait
```

### 附件、`/` 命令、提及与跨 Space 回复

- **附件：** 在 Web 输入框附加图片或文本文件；CLI 可重复传入 `--image <path>` 附加图片。
- **斜杠命令与 skills（`/`）：** 输入 `/` 调用来自当前 Space、Home Space、已挂载 Mods 或平台的 prompt templates 与 skills（如 `/skill:name`，详见 [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)）。Prompt templates 支持插值 `{{cohub.session.id}}`、`{{cohub.space.id}}` 和 `{{cohub.user.uuid}}`，未知或不可用变量保留原文。
- **提及（Mentions）：** 输入 `@space` 引入其他可访问 Space 的上下文；粘贴公开 App URL 可生成 App 提及；选择你的连接或[机器](/zh/docs/workspace/machines)，让 Agent 使用它；输入 `@` 提及 Space 成员会向有权限打开该对话的成员发送通知（通知渠道见 [收件箱与通知](/zh/docs/account/inbox-and-notifications)）。
- **仅记录备注（不触发 AI 回复）：** 使用 `cohub prompt --note` 在对话中写入一条不触发 Agent 回复的消息。
- **跨 Space 回复（`--reply`）：** 将任务交给另一个 Space，并在其完成后把最终回复送回调用方 Chat：

```bash
cohub -s <targetSpace> prompt --reply "汇总 docs/ 最近的改动"
```

## 右侧工作区面板（5 个标签页）

Chat 右侧的工作区面板（`Ctrl ⌥ →` / `Ctrl Alt →` 切换显隐）按以下顺序提供最多 5 个标签页：

| 标签页 | 内部键 | 展示内容 | 显示条件 |
| --- | --- | --- | --- |
| **本对话**（This chat） | `session` | 当前对话生成的 **媒体** 与 Agent 通过 `write`/`edit` 工具修改的 **改动的文件**，支持跳回对应回合 | 始终显示 |
| **文件**（Files） | `files` | 工作区文件树、上传、新建文件/Board/文件夹、HTML 预览与运行中的 Sandbox 端口 | 始终显示 |
| **媒体**（Media） | `media` | 整个 Space 的媒体生成流 | 需具备 `taskrun.view` 权限 |
| **应用**（Apps） | `apps` | 当前 Space 已发布 App、已安装 App 与市场入口 | 始终显示 |
| **定时**（Scheduled） | `scheduled` | 当前 Space 配置的定时提示 / cron job | 定时任务可用（`cronjob.view`）时显示 |

通过 CLI 查看某个对话改动过的 Space 文件：

```bash
cohub -s <space> spaces sessions files <sessionId> --limit 100
```

## 回合控制：排队、引导、停止与分叉

### 排队中的 follow-up

Agent 正在执行任务时，新消息会作为 follow-up 进入队列。每轮结束后，Cohub 读取队列中第一条消息的发送者在 Home Space 中的 `.cohub/agent.json`。例如，希望人类消息逐条处理、连续的 Agent 消息一起处理，可以使用以下配置：

```json
{
  "version": 1,
  "followupDelivery": "one_by_one",
  "agentFollowupDelivery": "together"
}
```

`followupDelivery` 控制人类和自动化任务的消息。可选的 `agentFollowupDelivery` 单独控制 Agent 发起的消息，包括其他对话发来的请求和回信。省略这个字段时，Agent 消息沿用 `followupDelivery`。没有配置文件或 Home Space 时，所有消息默认使用 `together`。

- `together`：将队列中连续使用此设置的消息放入同一回合，保留每条消息的内容和顺序，统一回复一次。超出单回合消息数量或字节限制的部分留到下一轮。
- `one_by_one`：每条消息单独执行一个回合，前后的消息分开处理。

例如，按照上面的配置，依次收到 Agent A、Agent B、人类 C、Agent D 时，第一轮一起处理 A 和 B，第二轮处理 C，第三轮处理 D。两项都设为 `together` 时，这四条消息可以一起处理。

### 引导（Steer）、停止（Stop）、取消与分叉（Fork）

- **引导（Steer）：** 云端 Turn 会等待当前工具调用完成，在下一次模型请求前停止，把引导消息连同工具结果一起作为下一回合执行；本地 Harness 上的 Turn 会立即停止。排队的引导消息按顺序在同一回合中优先处理，不受上述两项设置影响。引导消息和普通排队消息遇到斜杠命令或 Shell 命令、Harness 或审批模式不同，或超出单回合上限时，都会另起一回合。Web 端可在排队消息上点击 **现在引导**（Steer now），CLI 可用 `--steer` 或 `turns steer`。
- **停止（Stop）：** 立即中断当前运行中的 Turn。在 Web 端，停止还会把排队中的引导和 follow-up 按原顺序退回输入框（位于现有草稿之前；包含无法退回输入框的附件的消息会留在队列中）。对于 Cohub 无法联系但已在远端结束的终端任务，可使用 `turns stop --confirm-stopped` 结单。
- **取消（Cancel）：** 在排队中的 follow-up 开始执行前将其取消。
- **分叉（Fork）：** 从任意已结束的 Turn 分叉出一条新 Chat，保留原对话历史不变。

```bash
cohub -s <space> prompt --session <sessionId> --steer "先不要重构，直接补测试"
cohub -s <space> spaces sessions turns steer <sessionId> <turnId>
cohub -s <space> spaces sessions turns cancel <sessionId> <turnId>
cohub -s <space> spaces sessions turns stop <sessionId> <turnId>
cohub -s <space> spaces sessions turns fork <sessionId> <turnId> --title "备选方案"
cohub -s <space> spaces sessions turns wait <sessionId> <turnId> --stream --timeout 10m
```

## 语音朗读（Read aloud）

在 `.cohub/speech.json` 中配置 TTS 音色后，已完成的 Agent 回复可朗读播放（音频与语音模型见 [模型与多模态生成](/zh/docs/create/media-and-models)）：

```json
{
  "tts": {
    "model": "qwen-audio-3.1-tts-flash",
    "meta": { "voice_prompt": "A calm, clear narrator with a warm tone" },
    "parameters": { "instructions": "Speak at a relaxed pace." }
  }
}
```

- **生效优先级：** Cohub 依次查找 **Space**（`.cohub/speech.json`）→ **用户**（Home Space `.cohub/speech.json`）→ **平台**（平台 Space `.cohub/speech.json`），首个定义 `tts` 的层级整体生效（不同层级不会合并）。三层均未配置时，界面不显示朗读按钮。Space 内文件写入即生效；用户级与平台级文件须在对应 Space 创建并发布 Save 后生效。
- **渲染与缓存：** 仅朗读已完成 Agent 回合的最终回复，自动剔除代码块、链接、URL 与 Markdown 标记；超过 6,000 字符的内容会在句界截断，并按段切片（首段较短以便尽早开播，后续每段约 480 字符上限）。音频按回复和音色渲染一次并缓存于 `turn.meta.speech[voice]`，同音色查看者共享，由触发朗读的用户按生成任务计费。
- **Web 端：** 点击回复下方的朗读按钮即可在首段就绪后按序播放（同一时间仅播放一条回复）。
- **CLI：**

```bash
cohub -s <space> spaces sessions turns speak <sessionId> <turnId>
cohub -s <space> spaces sessions turns speak <sessionId> <turnId> --no-wait --json
```

默认等待全部音频段完成并输出 URL；传入 `--no-wait` 会立即返回。除非所有分段均成功完成，否则退出码为 `1`。

## 置顶对话

置顶的对话显示在 Chats 列表顶部、Space 筛选胶囊的上方，不受当前筛选影响。每个置顶显示所属 Space 的头像和名称，头像右上角显示未读或运行状态。

- **置顶与取消：** 在 Chats 或 Space 对话列表里打开对话的菜单（右键，触屏上长按），选择 **置顶对话**；打开的对话也可以在顶部的 **更多** 菜单里置顶。
- **调整顺序：** 直接拖动置顶的对话。触屏上长按到菜单出现后，手指不松开继续拖动即可。
- **置顶较多时：** 放不下时点 **+N** 展开其余的，展开后在置顶区域内上下滚动。
- **只对自己生效：** 置顶使用你个人的系统标签 `user:pinned`，其他成员看不到；你的每台设备上置顶的内容和顺序都一致。归档对话不会取消置顶。

```bash
cohub spaces sessions pin <sessionId>
cohub spaces sessions unpin <sessionId>
cohub me sessions --pinned
```

## 归档、标签与访问控制

- **归档对话：** 归档会为对话打上 Space 级系统标签 `session:archived`（`Archived`），对**该 Space 的所有成员生效**，将其从默认活跃列表中隐藏。向已归档对话发送任意新消息会自动恢复该对话。运行中的对话不能直接归档，须先停止。
- **标签与管理命令：** 可通过 `cohub prompt --label <ref>` 为对话加标签，或使用 `cohub spaces sessions` 子命令重命名、查看统计、实时跟踪事件与调整单条对话的访问覆盖策略。

```bash
cohub -s <space> spaces sessions ls
cohub -s <space> spaces sessions ls --archived
cohub -s <space> spaces sessions ls --all
cohub -s <space> spaces sessions archive <sessionId>
cohub -s <space> spaces sessions unarchive <sessionId>
cohub -s <space> spaces sessions rename <sessionId> "发布检查清单"
cohub -s <space> spaces sessions stats <sessionId>
cohub -s <space> spaces sessions tail <sessionId>
cohub -s <space> spaces sessions access get <sessionId>
```

## 快捷键

以下快捷键与界面内 **帮助** 面板（`?`）定义完全一致：

| 范围 | 操作 | 快捷键 |
| --- | --- | --- |
| 全局 | 全局搜索 | `⌘K` / `Ctrl K` |
| 全局 | 新建对话 | `⌘O` / `Ctrl O` |
| 全局 | 聚焦我的对话 | `⌘⇧U` / `Ctrl Shift U` |
| 全局 | 捕获与标记 | `⌘⇧S` / `Ctrl Shift S` |
| 全局 | 切换左侧栏 | `Ctrl ⌥ ←` / `Ctrl Alt ←` |
| 全局 | 切换右侧栏 | `Ctrl ⌥ →` / `Ctrl Alt →` |
| 全局 | 打开帮助 | `?` |
| Session 页面 | 打开模型选择器 | `⌘ Shift M` / `Ctrl Shift M` |
| Session 页面 | 聚焦输入框 | `i` |
| Session 页面 | 向下 / 向上滚动 | `j` / `k` |
| Session 页面 | 下一回合 / 上一回合 | `Shift J` / `Shift K` |
| Session 页面 | 顶部 / 底部 | `g g` / `G` |
| 模型选择器 | 下一个 / 上一个模型 | `↓` 或 `Ctrl N` / `↑` 或 `Ctrl P` |
| 模型选择器 | 选择 / 关闭 | `Enter` / `Esc` |
| 输入框 | 发送 / 强制发送 | `Enter` / `⌘↵` 或 `Ctrl ↵` |
| 输入框 | 换行 / 失焦 | `Shift ↵` / `Esc` |
| 文件 | 保存文件 | `⌘S` / `Ctrl S` |

## 边界与常见错误

- **Chat 与 `session` 术语对应：** 产品文档与 Web 界面称为 **Chat（对话）**，CLI（`cohub spaces sessions ...`、`cohub prompt --session <id>`）、SDK 与 HTTP API（`/api/sessions/:id`）中同一对象称为 **session**。
- **`.cohub/agent.json` 格式错误会阻塞排队消息：** 文件必须是 Home Space 工作区内的普通文件，大小不超过 4,096 字节。必须提供 `version`（`1`）和 `followupDelivery`，可以额外提供 `agentFollowupDelivery`。两个投递字段只接受 `together` 或 `one_by_one`。配置无效或包含未知字段时，消息会留在队列中。修复配置后，下次发送消息或回合结束时会重新处理队列。
- **改动的文件仅记录 Agent 的 `write`/`edit` 工具：** **本对话 → 改动的文件** 与 `cohub spaces sessions files` 只归属 Agent 通过 `write` 与 `edit` 工具对 `/workspace` 内文件所做的改动。通过 shell 命令执行的写入或工作区外的路径不会显示在此处；查看全部未提交改动请使用 `cohub -s <space> spaces files diff`。
- **运行中的 Chat 无法归档：** 对话有活跃回合时执行归档会返回 HTTP `409`（`session is running; stop it before archiving`），请先停止当前回合。
- **语音朗读常见错误：** 三层均未配置音色返回 `404 speech_unavailable`；回合未完成或去除代码/链接/Markdown 后无可朗读文本返回 `409 turn_not_speakable`；Space 仍在准备阶段返回 `503 speech_config_preparing`（不会回退到其他层级）。
- **统一使用顶层命令 `cohub prompt`：** 发送提示请使用正式顶层命令 `cohub prompt`，不要使用已隐藏的旧子命令。

## 下一步

- [Spaces](/zh/docs/workspace/spaces) —— 管理 Space、Home Space 配置与 Space 设置
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 查看工作区文件、Diff 与 Sandbox 端口
- [Saves](/zh/docs/workspace/saves) —— 保存工作区里程碑并分叉新 Space
- [本地 Runtime](/zh/docs/workspace/local-runtime) —— 绑定本地目录并运行本地 Harness
- [任务与定时提示](/zh/docs/extend/tasks-and-schedules) —— 查看后台运行任务与配置定时调度
- [BYOK](/zh/docs/account/byok) —— 添加自定义模型 Provider 或接入 ChatGPT（Codex）订阅
- [CLI](/zh/docs/developers/cli) —— 完整 `cohub prompt` 与 session 命令参考
