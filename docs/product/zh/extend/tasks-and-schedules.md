---
title: 任务与定时提示
description: 跨 Space 或账户查看后台任务运行记录，按延迟或指定时间发送一次性提示，并在 Web 应用与 CLI 中创建、暂停、编辑和排查周期性定时提示。
seoDescription: 在 Cohub 中查看 Space 与账户级后台任务运行记录，使用 cohub prompt 的 --delay-ms 和 --at 安排一次性延迟或定时提示，并在工作区定时面板或 cohub cron-jobs 中创建、编辑、暂停周期性 cron 提示与排查执行状态。
---

本页说明如何在不保持对话打开的情况下运行并追踪 Cohub 中的异步工作：查看后台**任务运行记录**（Task runs）、安排一次性延迟或指定时间的提示，以及在 Web 应用或 CLI 中管理周期性**定时提示**（Cron Jobs）。

## 后台任务运行记录

Cohub 中的异步操作——包括定时提示、Sandbox 命令、App Action、保存检查点、多模态生成和 Space Hooks——都在后台队列执行，并写入可查询的**任务运行记录**（Task run）。每条记录包含状态（`pending`、`running`、`completed` 或 `failed`）、尝试次数、时间戳、输出或错误信息，以及关联资源链接（如检查点、定时提示或画板）。

### 常见任务类型

| `taskType` | Web UI 标签 | 触发来源 |
| --- | --- | --- |
| `send_message` | 发送消息 | 延迟提示、指定时间（`--at`）或周期性定时提示 |
| `run_command` | 运行命令 / App Action | 命令执行与 App Action 调用 |
| `space_hook` | — | 命中规则的 Space Hooks 与入站 Webhook |
| `save_checkpoint` | 保存检查点 | 创建 Space Save |
| `generation` | 生成 | 图像、视频、语音或音乐等多模态生成 |
| `turn_speech` | 朗读 | 对话回合的语音朗读 |
| `create_space` | — | Space 初始化 |

### 查看任务运行记录

- **Web UI：** 在 Space 左侧边栏打开**任务**（Tasks）浏览当前 Space 的运行记录。点击任意任务进入详情页（`/spaces/<spaceId>/tasks/<taskId>`），查看状态、耗时、尝试次数、命令或生成输出、原始结果 JSON、错误详情，以及返回所属定时提示或检查点的快捷链接。
- **CLI：** 使用 `cohub tasks` 按 Space、会话、定时任务、任务类型或状态（`active`、`pending`、`running`、`completed`、`failed`）筛选：

```bash
# 查看 Space 中正在排队或运行的任务
cohub tasks ls --space <space> --status active

# 按任务类型或定时任务筛选，或以 JSON 查看单条详情
cohub tasks ls --space <space> --type space_hook --limit 20
cohub tasks ls --cron-job <cronJobId>
cohub tasks get <taskRunId> --json
```

存在更多记录时，`cohub tasks ls` 会输出分页游标，可通过 `--cursor <cursor>` 继续翻页。

## 延迟与指定时间的一次性提示

如果只想在未来触发一次提示而无需创建周期性定时任务，可向 `cohub prompt` 传入 `--delay-ms` 或 `--at`：

- `--delay-ms <ms>`：延迟指定的正整数毫秒后再派发。
- `--at <iso>`：在未来的指定 ISO 8601 时间点派发一次，时间必须带有明确的时区偏移或 `Z`（例如 `2026-12-10T09:00:00+08:00` 或 `2026-12-10T01:00:00Z`）。

两个选项都会入队一条 `send_message` 任务，并返回 `taskRunId` 与 `scheduledAt`。省略 `--session` 会在触发时新建 Chat，传入 `--session <id>` 则投递到已有 Chat。

```bash
# 10 分钟后向指定会话发送跟进提示
cohub -s <space> prompt --session <sessionId> --delay-ms 600000 "Check if the deploy finished."

# 在指定时间新建会话并触发提示
cohub -s <space> prompt --at 2026-12-10T09:00:00+08:00 --title "Release check" "Review open release tasks."
```

使用 `--delay-ms` 或 `--at` 时同样可附加 `-m/--model`、`-p/--provider`、`--thinking-level`、`--read-only`、`--label` 与 `--env` 等提示参数。

## 周期性定时提示（Cron Jobs）

**定时提示**按标准 **5 字段 cron 表达式**（`分 时 日 月 周`，如 `0 9 * * 1-5`）与 **IANA 时区**（如 `Asia/Shanghai` 或 `UTC`）周期执行。每次触发都会生成一条关联到该定时任务的 `send_message` 任务运行记录。

### 在 Web UI 中管理定时提示

1. 在 Space 右侧面板切换到**定时**（Scheduled）标签页。
2. 点击**新建定时提示**（New scheduled prompt），填写标题、提示内容、5 字段 cron 表达式、时区与模型（可选，默认使用 Space 默认模型）。
3. 点击已有定时提示可查看完整提示词、模型与提供商、cron 表达式、时区以及目标会话（固定会话 ID 或**每次运行新建会话**）。
4. 在顶部操作栏可执行**编辑**（仅限 `send_message` 类型）、**暂停 / 恢复**、**删除**或复制任务 ID。
5. 在底部运行记录区域点击**加载运行记录**（Load runs）即可查看历史执行并跳转至单条任务详情页。

### 在 CLI 中管理定时提示

使用 `cohub prompt --cron` 搭配 `--timezone` 创建周期任务，再通过 `cohub cron-jobs` 查询、修改、启停或删除：

```bash
# 创建工作日早间定时提示（每次运行新建会话）
cohub -s <space> prompt \
  --cron "0 9 * * 1-5" \
  --timezone Asia/Shanghai \
  --title "Daily triage" \
  "Summarize new issues and list blockers."

# 列出单个 Space 或跨账户的定时任务（--filter 支持 mine|all|paused|attention）
cohub cron-jobs ls <space>
cohub cron-jobs ls --filter attention

# 查看、更新、暂停/恢复或删除定时任务
cohub cron-jobs get <cronJobId>
cohub cron-jobs update <cronJobId> --cron "30 9 * * 1-5" --timezone UTC --title "Weekday triage"
cohub cron-jobs toggle <cronJobId> off
cohub cron-jobs toggle <cronJobId> on
cohub cron-jobs delete <cronJobId>

# 查看某个定时任务的历史运行记录
cohub cron-jobs runs <cronJobId> --limit 20
```

`cohub cron-jobs update <id> --payload <jsonOrPath>` 支持直接传入 JSON 对象字符串或 JSON 文件路径；更新时服务端会自动保留路由与归属字段，避免意外覆盖。

## 权限与可见性

| 角色 / 范围 | 所需权限 | 可执行操作 |
| --- | --- | --- |
| Space **Host** 与 **Builder** | `cronjob.view`、`cronjob.manage`、`taskrun.view` | 查看 Space 内任务运行记录；创建、编辑、启停与删除定时提示 |
| Space **Guest** | 无任务与定时权限 | 无法查看任务运行记录或管理定时提示 |
| 账户级列表 | `user.taskrun.list`、`user.cronjob.list` | 不传 `--space` 的 `cohub tasks ls` 与不传 `<spaceId>` 的 `cohub cron-jobs ls` 需要对应账户范围权限 |

查询某条定时任务的运行历史（`cohub cron-jobs runs <id>`）时，系统还会校验目标 Space 与 Session 的 `taskrun.view` 权限。

## 边界与常见错误

### 硬性限制与行为边界

- **调度参数互斥：** 单次 `cohub prompt` 只能使用 `--delay-ms`、`--at`、`--cron` 中的一个。
- **不兼容的提示参数：** 定时或延迟提示不能与 `--wait`、`--stream`、`--note`、`--reply` 或 `--compact-first` 同时使用。
- **发送时决定 Harness：** 发往已有 Chat 且未指定 `--harness` 的定时提示，沿用该 Chat 在执行那一刻的 Harness 和模型。使用 Local Harness 时，执行时 Cohub Local 需要在线，否则本次运行失败并记录原因。
- **Cron 格式与时区：** 仅支持标准 **5 字段** cron 表达式（不支持秒字段）；时区必须为有效 IANA 名称。CLI 中 `--cron` 必须同时传入 `--timezone`（API 未指定时默认使用 `Asia/Shanghai`）。
- **Web UI 编辑范围：** 定时详情页的表单编辑仅适用于 `send_message` 类型；其他任务类型的 payload 以只读 JSON 展示。
- **分页默认值：** `cohub tasks ls` 默认 `--limit 50`，`cohub cron-jobs runs` 默认 `--limit 20`，均采用 `<createdAtISO>|<id>` 游标分页。

### 常见错误

| 错误或现象 | 原因 | 处理方式 |
| --- | --- | --- |
| `Use only one of --delay-ms, --at, or --cron` | 同一次 `cohub prompt` 传入了多个调度参数。 | 仅保留一种调度方式。 |
| `--timezone is required with --cron` | 使用 `--cron` 时未提供 IANA 时区。 | 补充 `--timezone <IANA>`，如 `--timezone UTC` 或 `--timezone Asia/Shanghai`。 |
| `sendAt must include timezone, e.g. 2026-05-09T10:00:00+08:00` | `--at` 时间戳缺少时区偏移或 `Z`。 | 在 ISO 8601 时间末尾加上偏移量（如 `+08:00`）或 `Z`。 |
| `sendAt must be in the future` | `--at` 时间为过去或当前时刻。 | 改为未来的时间点。 |
| `delayMs must be a positive integer, e.g. 600000` | `--delay-ms` 为 `0`、负数或非整数。 | 传入大于 0 的整数毫秒值。 |
| `cronExpression must have 5 fields, e.g. 0 9 * * *` | 传入了带秒字段的 6 字段表达式或语法无效。 | 改用标准 5 字段 cron 表达式。 |
| `--wait and --stream cannot be combined with --note, --reply, or scheduling` / `notes cannot be scheduled` | 尝试对定时提示启用等待/流式输出，或定时发送 `--note`。 | 定时派发时移除 `--wait`/`--stream`/`--note`，随后通过 `cohub tasks get` 查看 `taskRunId`。 |
| 查看任务或管理定时提示返回 `403` | 当前角色为 Guest，缺少 `taskrun.view` 或 `cronjob.manage`。 | 请 Space Host 调整为 Builder 或 Host 角色。 |

## 下一步

- [Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks) — 用事件驱动和入站 HTTP Webhook 自动执行命令、提示或 App Action
- [Chats](/zh/docs/workspace/chats) — 会话、回合、模型参数与即时 `cohub prompt` 用法
- [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts) — 为定时运行的 Agent 复用指令、Skills 与提示模板
- [成员、邀请与权限](/zh/docs/collaborate/members-and-access) — Space 角色与权限范围说明
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令参考
