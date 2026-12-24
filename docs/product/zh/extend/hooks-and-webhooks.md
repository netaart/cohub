---
title: Space Hooks 与 Webhooks
description: 在 .cohub/hooks/ 下编写声明式 YAML 或 JSON 文件，按 Space 事件、渠道消息和入站 HTTP Webhook 自动执行 Shell 命令、发送 Agent 提示或调用已发布的 App Action。
seoDescription: 在 .cohub/hooks/ 中配置 YAML 或 JSON Space Hooks，匹配文件变更、回合结束、检查点、任务更新、渠道消息或入站 Webhook 事件，自动运行 Shell 命令、Agent 提示或 App Action，并用 cohub spaces webhooks 管理。
---

本页说明如何在不维护轮询脚本的情况下，自动响应 Space 内活动与外部 HTTP 请求：在 `.cohub/hooks/` 中放置声明式配置文件，当匹配的事件或入站 Webhook 到达时自动执行 Shell 命令、发送 Agent 提示或调用已发布的 App Action。

## Space Hooks 工作方式

每条 Hook 都是位于 Space 工作区 `.cohub/hooks/` 顶层的 `.yml`、`.yaml` 或 `.json` 文件（不会加载子目录）。每个文件必须声明：

- `schema: cohub.space-hook.v1`
- `on`：事件名称（`on.event`）及对应事件的过滤条件
- **且仅能声明一种**动作：`run`、`prompt` 或 `uses`

### 派发、缓存与防循环机制

- **两阶段执行：** 广播类 Space 事件先进入内部派发任务（`space_hook.dispatch`），从 Redis 缓存读取 Hook 定义（有定义时 **5 分钟 TTL**；`.cohub/hooks/` 为空时 **30 秒负缓存 TTL**）。派发阶段不会写入 `task_runs` 记录。
- **缓存刷新：** 当触发 `space.workspace.ready`，或 `.cohub/hooks/` 下任意文件发生变更时，缓存会自动失效。
- **执行记录：** 只有至少命中一条 Hook（或入站 Webhook 匹配到目标 Hook）时，Cohub 才会入队一条 `space_hook` 任务运行记录，逐条校验命中 Hook 的 SHA-256 定义指纹，并以 **Space 所有者**的身份执行。
- **防重入循环：** `space.fs.changed` 始终忽略 `.cohub/**` 路径；由 Hook 产生的 `session.turn.finalized` 与 `task.updated` 事件也会被自动过滤，避免 Hook 触发自身形成死循环。

## 支持的事件与过滤条件

| `on.event` | 触发时机 | `on` 下支持的过滤字段 |
| --- | --- | --- |
| `space.fs.changed` | 工作区文件发生创建、修改、删除或重命名（不含具体路径的纯同步信号不会触发） | `paths`（glob 列表）、`ignore`（glob 列表；始终忽略 `.cohub/**`）、`kinds`（`create`、`modify`、`delete`、`rename`） |
| `space.workspace.ready` | Space 工作区就绪 | 无 |
| `session.turn.finalized` | Chat 回合结束（排除 Hook 自身发起的回合） | `sessionIds`、`ignoreSessionIds`、`sources`（回合 `meta.source`）、`labels`（会话标签过滤 `any`、`all`、`none`） |
| `checkpoint.created` | 创建了 Space Save（检查点） | 无 |
| `app.version.published` | 发布了 Space App 版本 | 无 |
| `task.updated` | 任务运行状态变更（排除 Hook 派生的子任务） | 无 |
| `webhook` | 外部或 CLI 向 `/api/spaces/:id/webhooks/<name>` 发送 `POST`（不会被广播事件触发） | `secret`（可选共享密钥，最长 256 个字符） |
| `connection.message` | 有人向 Space 用作渠道的机器人发送消息（见 [渠道消息](#渠道消息)） | `connections`（连接 ID 或连接器名称）、`chats`（外部会话 ID）、`contains`（文本片段） |
| `connection.event` | 渠道的机器人收到消息以外的动静：表情回复、按钮点击、成员加入、文档被编辑等（见 [渠道事件](#渠道事件)） | `connections`、`chats`、`types`（事件类型） |
| `session.prompt.submit` | 消息成为回合之前；Hook 可以修改或拦截它（见下文） | `sessionIds`、`ignoreSessionIds`、`sources` |

`on.labels` 仅适用于 `session.turn.finalized`，`on.secret` 仅适用于 `webhook`，`on.connections` / `on.chats` 仅适用于 `connection.message` 与 `connection.event`，`on.contains` 仅适用于 `connection.message`，`on.types` 仅适用于 `connection.event`。

## 动作类型：run、prompt 与 uses

每个 Hook 文件只能配置一种动作。

### `run`：执行 Shell 命令

在 Space 的 Sandbox 中作为 `run_command` 子任务运行 Shell 命令，支持可选的 `timeoutSecs`（默认 `600`，上限 `1800`）和 `env`。

```yaml
schema: cohub.space-hook.v1
on:
  event: space.fs.changed
  paths:
    - "src/**"
  ignore:
    - "**/*.tmp"
  kinds:
    - create
    - modify
timeoutSecs: 300
env:
  NODE_ENV: test
run: |
  set -euo pipefail
  echo "Changed files (${COHUB_HOOK_FS_CHANGE_COUNT}):"
  printf '%s\n' "${COHUB_HOOK_FS_PATHS}"
```

### `prompt`：发送 Agent 提示

向已有 Chat（通过 `prompt.sessionId` 指定，系统会校验其属于当前 Space）发送提示，或在省略 `sessionId` 时新建 Chat。`prompt` 既可写为纯字符串，也可写为对象：

```yaml
schema: cohub.space-hook.v1
on:
  event: session.turn.finalized
  labels:
    any:
      - "Review"
prompt:
  title: "Post-turn check"
  text: "Inspect the latest turn output and summarize any follow-up work."
  intent: followup
  accessMode: read_only
  model: claude-sonnet-4-5
  labelRefs:
    - "Automated"
```

`prompt` 对象支持字段：`text`（必填；也兼容别名 `content`）、`sessionId`、`title`、`intent`（`followup` 或 `steer`）、`accessMode`（`read_only` 或 `full_access`）、`model`、`provider`、`thinkingLevel` 与 `labelRefs`。Cohub 会自动在提示末尾附加 `---` / `Hook context` 上下文块，包含非空的事件元数据、变更路径、（对 Webhook 而言）JSON 请求体，以及（对 `connection.message` 与 `connection.event` 而言）以引用形式附上的消息或事件，并标明它来自 Cohub 之外。

### `uses`：调用已发布的 App Action

按 `username/spaceSlug/appSlug/action` 格式调用已发布的目录型 App Action，并通过标准输入传入可选的 JSON 可序列化 `with` 参数（上限 16 KB）：

```yaml
schema: cohub.space-hook.v1
on:
  event: checkpoint.created
uses: acme/tools/notifier/send
with:
  channel: releases
```

## Hook 上下文与环境变量

Cohub 会向每次 `run` 与 `uses` 执行注入系统 `COHUB_HOOK_*` 环境变量（同时将非空字段镜像到 `prompt` 的上下文附录）。用户声明的 `env` 永远不会覆盖系统 `COHUB_HOOK_*` 变量；可选字段在无值时导出为空字符串，方便使用 `set -u` 的脚本安全展开。

- **始终存在：** `COHUB_HOOK_PATH`、`COHUB_HOOK_TASK_RUN_ID`、`COHUB_HOOK_EVENT_ID`、`COHUB_HOOK_EVENT_TYPE`、`COHUB_HOOK_SPACE_ID`、`COHUB_HOOK_OCCURRED_AT`、`COHUB_HOOK_EXECUTION_USER_ID`。
- **事件相关：** `COHUB_HOOK_ACTOR_USER_ID`、`COHUB_HOOK_SESSION_ID`、`COHUB_HOOK_TURN_ID`、`COHUB_HOOK_CHECKPOINT_ID`、`COHUB_HOOK_APP_ID`、`COHUB_HOOK_APP_VERSION_ID`、`COHUB_HOOK_APP_VERSION`。
- **文件变更（`space.fs.changed`）：** `COHUB_HOOK_FS_CHANGE_COUNT`、`COHUB_HOOK_FS_PATHS`（换行分隔，最多 100 条路径）、`COHUB_HOOK_FS_KINDS`（逗号分隔）。
- **任务更新（`task.updated`）：** `COHUB_HOOK_TASK_ID`、`COHUB_HOOK_TASK_TYPE`、`COHUB_HOOK_TASK_STATUS`、`COHUB_HOOK_TASK_CHANGED`、`COHUB_HOOK_TASK_ERROR`。
- **入站 Webhook（`webhook`）：** `COHUB_HOOK_WEBHOOK_NAME`、`COHUB_HOOK_WEBHOOK_BODY`（原始 JSON 字符串；空请求体为 `null`）。
- **渠道消息（`connection.message`）：** `COHUB_HOOK_CONNECTION_ID`（消息所属的连接）、`COHUB_HOOK_CONNECTION_MESSAGE`（JSON：`connectionId`、`connector`、`chatId`、`messageId`、`sender`、`text`）。
- **渠道事件（`connection.event`）：** `COHUB_HOOK_CONNECTION_ID`、`COHUB_HOOK_CONNECTION_EVENT`（JSON：`connectionId`、`connector`、`type`、`chatId`、`messageId`、`actor`、`data`）、`COHUB_HOOK_CONNECTION_EVENT_TYPE`（即其中的 `type`）。

完整事件载荷同样保存在 `space_hook` 任务运行记录的 `payload.data.event` 中，可通过 `cohub tasks get <taskRunId> --json` 或 `GET /api/tasks/:id` 获取。

## Prompt Hook：发送前检查并修改消息

`session.prompt.submit` Hook 在消息发送过程中运行，发送会等待它的结果。只支持 `run`；`timeoutSecs` 默认 10 秒，最长 60 秒。

```yaml
schema: cohub.space-hook.v1
on:
  event: session.prompt.submit
run: node .cohub/hooks/rewrite.mjs
onError: continue   # 或 block
```

脚本从 stdin 读取 JSON `{ event, context, request, submissionId }`，其中 `request` 包含 `content`、`model`、`provider` 和 `thinkingLevel`；同一条消息的 `submissionId` 不变，发送者回答问题之后也一样。

- 不输出内容并以 0 退出：消息原样发送。
- 输出 `{ "request": { … } }`：替换其中给出的字段，下一个 Hook 拿到的是替换后的结果。
- 输出 `{ "ask": { … } }`：发送前先问发送者（见下文）。
- 以 2 退出：拦截消息，stderr 是发送者看到的原因，不会生成回合。
- 出错或超时时按 `onError` 处理：`continue` 忽略这个 Hook，`block` 拦截消息。

Hook 以 Space 所有者身份在 Space 沙盒中运行，因此协作者发送的消息也会经过它。Cohub 仍会像发送者亲自选择一样校验最终的模型和计费。在 Chat 中，发送者默认看到自己写的内容，可以用按钮切换到实际发送的内容；回合统计会列出每个 Hook 的结果和耗时，并链接到它的日志。

### 让发送者确认

Hook 可以先扣住消息，等发送者确认后再发出，比如在一次昂贵的生成之前。输出一个 `ask`，问题格式与 `cohub decision` 相同（`noul`、`choice`、`score`，最多 10 个），还可以附带 `data`（任意 JSON，最多 16 KB），之后会原样交回给这个 Hook：

```json
{
  "ask": {
    "title": "生成 10 个视频？",
    "state": "预计花费约 $20。",
    "questions": { "go": { "type": "noul", "instructions": "仍然发送？" } }
  },
  "data": { "estimate": 20 }
}
```

消息不会进入 Agent。发送者会在输入框上方的卡片里看到它，可以回答，也可以选 **不发送**，把文字放回输入框。用 CLI 发送时，`cohub prompt` 会打印要运行的 `cohub ask answer` 命令；频道里会回复“Confirm this message in Cohub to send it”，由连接的所有者在 Cohub 里回答。24 小时内没有回答，问题过期，消息不会发出。

回答之后，Hook 链从提问的 Hook 继续，排在它前面的 Hook 不会再运行。提问的 Hook 会拿着同一个 `request` 再运行一次，stdin 里多一个 `ask` 字段：`{ id, answers, answeredBy, data }`。这一次它可以放行、修改或拦截消息，但不能再提问。回答只是输入，不等于同意：自由填写的内容由 Hook 自己判断。后面的 Hook 也可以再提问，一条消息最多确认 5 次。

回答后按发送时生效的 Hook 处理：如果提问的 Hook 或排在它前面的 Hook 在等待期间被修改或删除，消息会被拦截，提示发送者重新发送；期间新增的 Hook 照常运行。提问的 Hook 处理回答时出错，无论 `onError` 怎么设都会拦截。回答后被拦截的消息会留在卡片上，发送者可以把它放回输入框。

无法展示的问题会直接拦截消息，即使设置了 `onError: continue`：`ask` 格式无效、同一个 Hook 在回答后再次提问，或者没有人能确认这条消息，比如 App 代表某人发送的消息，或其他 Chat 交回的回复。

## 入站 Webhooks

在 `.cohub/hooks/<name>.yml`（或 `.yaml` / `.json`）中将 `on.event` 设为 `webhook`，即可声明一个入站 HTTP Webhook。文件主名 `<name>` 必须满足 `^[a-z0-9][a-z0-9_-]{0,63}$`。

```yaml
schema: cohub.space-hook.v1
on:
  event: webhook
  secret: whsec_replace_me
prompt:
  title: "CI failure triage"
  text: "Inspect the webhook payload and check failing tests in the workspace."
```

### 调用与测试 Webhooks

- **触发端点：** `POST /api/spaces/:id/webhooks/<name>` 接收可选的 JSON 请求体（最大 **64 KB**，空请求体视为 `null`），成功后返回 **HTTP 202** 及 `{ taskRunId, hook, eventId }`。
- **鉴权方式：** 触发端点无需 Cohub 用户 Token。配置 `on.secret` 后，调用方需通过 `x-cohub-webhook-secret` 请求头或 `?secret=<value>` 查询参数传入密钥（服务端使用常量时间比对）。只有在任何持有 Space ID 的调用方都可触发该 Hook 时，才省略 `on.secret`。
- **转发请求头：** 仅向事件载荷转发 `content-type`、`user-agent` 与 `x-request-id`，其余鉴权头、Cookie 与签名头都会被丢弃。
- **列表端点：** `GET /api/spaces/:id/webhooks` 需要 `file.view` 权限，返回 `{ name, path, action, hasSecret }`，不会暴露密钥明文。
- **CLI 管理与本地测试：** Webhook 通过 `.cohub/hooks/` 文件、HTTP API 与 `cohub spaces webhooks` 管理（Web 应用中没有独立的 Webhooks 列表页）：

```bash
# 列出 Space 中已声明的 webhook hooks
cohub -s <space> spaces webhooks ls

# 打印供外部服务调用的完整 Webhook URL
cohub -s <space> spaces webhooks url ci-triage

# 带 JSON 载荷与密钥测试触发 Webhook
cohub -s <space> spaces webhooks trigger ci-triage \
  --body '{"branch":"main","status":"failed"}' \
  --secret whsec_replace_me

# 查看最近的 Hook 执行记录
cohub tasks ls --space <space> --type space_hook
```

## 渠道消息

把连接用作渠道的 Space（见 [外部消息渠道](/zh/docs/collaborate/channels)）会把渠道接收的每条消息作为 `connection.message` 事件收到：包括私聊消息，以及 `@提及` 机器人的群消息（关闭渠道的提及规则后，未提及的群消息也会触发）。

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.message
  # 可选：连接 ID 或连接器名称；省略表示该 Space 的所有渠道。
  connections: [feishu_bot]
  # 可选：外部会话（群聊、单聊）的 ID；省略表示全部。
  chats: [oc_1a2b3c]
  # 可选：消息文本包含其中任意一项时才运行，不区分大小写；省略表示全部消息。
  contains: ["://x.com/", twitter.com/, youtube.com/, youtu.be/]
run: |
  text=$(jq -r .text <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  id=$(jq -r .messageId <<<"$COHUB_HOOK_CONNECTION_MESSAGE")
  cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_message \
    --input "$(jq -n --arg id "$id" --arg text "Got it: $text" '{messageId:$id,text:$text}')"
```

`COHUB_HOOK_CONNECTION_MESSAGE` 是一段 JSON：`{ connectionId, connector, chatId, messageId, sender: { id, name }, text }`，其中 `text` 最多保留 8,000 个字符。`on.chats` 只与消息自身的 `chatId` 精确匹配；它不同于渠道的应答范围，不会匹配该外部会话所属的子区、频道或服务器。链接在 `text` 中会保留网址（飞书富文本为 `[文字](url)`），因此可以用 `on.contains` 只处理分享了链接的消息；被跳过的消息不会产生任务记录，也不会在 Sandbox 中运行任何内容。它只是粗筛：按普通子串匹配，所以应写 `://x.com/` 而不是 `x.com/`（`netflix.com/` 也包含它），具体链接仍由脚本自行识别。

### Hook 能对机器人做什么

发消息的人不是 Cohub 用户，所以 Hook 运行的内容只能在渠道允许的范围内操作：

- **不能直接使用连接。** 在 `connection.message` 或 `connection.event` Hook 运行的内容中，`cohub connections …` 会返回 403，外部消息因此无法触及 Hook 执行身份名下的账号。
- **只能通过渠道允许的动作操作机器人。** `cohub spaces channels run <connection> <action> --input '<json>'` 以连接所有者的身份运行动作，且该动作必须已由所有者在这个渠道上允许。默认不允许任何动作；所有者可在 **Space 设置 → 渠道** 中设置，或运行 `cohub spaces channels set <connection> --action send_message reply_message`。

Hook 本身仍与其他 Hook 一样，以 Space 所有者的身份运行。

### Hook 与渠道自身的 Chat

- 默认情况下，渠道仍会为这条消息创建 Chat 并回复。如果只想在 Hook 中处理消息，把渠道配置中的 `inbound.chat` 设为 `false`：`cohub spaces channels set <connection> --config '{"inbound":{"chat":false}}'`。
- 外部平台重复投递的同一条消息只触发一次；机器人自己发出的消息不会触发。

## 渠道事件

渠道的机器人收到的其他动静都是 `connection.event`。同一个事件类型在各个连接器上含义相同，所以一条 Hook 可以同时用于 Discord、飞书 / Lark、Telegram 和 Slack：

GitHub 渠道只接收仓库事件，不开启会话。`chatId` 为小写的 `owner/repo`，`data.number` 为 Issue 或 PR 编号。可按以下类型过滤： `pull_request.opened`, `pull_request.updated`, `pull_request.review_requested`, `pull_request.closed`, `pull_request.merged`, `review.submitted`, `review.commented`, `issue.opened`, `issue.labeled`, `issue.commented`, `ci.completed`.

| `type` | Discord 机器人 | 飞书 / Lark 机器人 | Telegram 机器人 | Slack |
| --- | --- | --- | --- | --- |
| `message.deleted` | 消息被删除 | 消息被撤回 | — | 消息被删除 |
| `reaction.added`、`reaction.removed` | 支持 | 支持 | 私聊，以及机器人是管理员的群 | 应用所在的频道 |
| `interaction` | 机器人消息上的按钮或下拉菜单 | 机器人卡片上的按钮、下拉选择或表单（`data.value` 是该组件的值） | 机器人消息上带 data 的按钮（`data.value`） | 应用消息上的按钮或菜单（`data.actionId`、`data.value`） |
| `command` | 渠道声明的斜杠命令 | — | — | — |
| `bot.added`、`bot.removed` | 机器人加入或离开服务器 | 机器人被拉进或移出群 | 机器人被拉进或移出群，或在私聊中被启动或屏蔽 | 应用加入或离开频道 |
| `member.joined`、`member.left` | 服务器成员（需要 Server Members 特权 Intent） | 群成员 | 群成员（机器人需是管理员） | 频道成员 |
| `direct.opened` | — | 有人打开了与机器人的单聊 | — | — |
| `document.edited`、`base.records_changed`、`calendar.changed` | — | 已订阅的文档、多维表格或日历发生变更 | — | — |

`cohub connections actions <connector>` 会列出每个连接器的事件；**资源库 → 连接** 中的连接页面会列出每个事件以及最近一次收到的时间。各平台需要先做哪些配置才会推送这些事件，见 [外部消息渠道](/zh/docs/collaborate/channels)。

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  # 可选：省略表示该 Space 的渠道收到的所有事件类型。
  types: [interaction]
  connections: [feishu_bot]
run: |
  value=$(jq -c .data.value <<<"$COHUB_HOOK_CONNECTION_EVENT")
  chat=$(jq -r .chatId <<<"$COHUB_HOOK_CONNECTION_EVENT")
  cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" send_message \
    --input "$(jq -n --arg chat "$chat" --arg text "Approved: $value" '{receiveId:$chat,text:$text}')"
```

`COHUB_HOOK_CONNECTION_EVENT` 是一段 JSON：`{ connectionId, connector, type, chatId, messageId, actor: { id, name, role }, data }`。平台提供身份时 `actor.role` 为 `owner`、`admin` 或 `member`，否则为 `null`。`on.chats` 的用法与 `connection.message` 相同；`on.types` 写了未知类型会被拒绝。

Discord 渠道声明的[斜杠命令](/zh/docs/collaborate/channels#discord-原生斜杠命令)以 `command` 事件到达。`data` 包含命令名 `name`、按参数名排列的 `options`（用户、身份组和频道是 `{ id, name }`，附件是 `{ id, name, contentType, size, url }`）、`guildId`，以及回复时要用的 `token`：

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  types: [command]
  connections: [discord_bot]
run: |
  token=$(jq -r .data.token <<<"$COHUB_HOOK_CONNECTION_EVENT")
  prompt=$(jq -r .data.options.prompt <<<"$COHUB_HOOK_CONNECTION_EVENT")
  if ./generate.sh "$prompt" image.png; then
    cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_command_file \
      --input "$(jq -n --arg token "$token" '{token:$token}')" --file image.png
  else
    cohub spaces channels run "$COHUB_HOOK_CONNECTION_ID" reply_command \
      --input "$(jq -n --arg token "$token" '{token:$token,content:"稍后再试"}')"
  fi
```

附件参数用 `download_attachment --input '{"url":"…"}' --output <path>` 下载。如果 `data.truncated` 为 `true`，说明参数太长没能传过来；`data.token` 仍在，可以用你自己的文案回复。

- 发生在某个外部会话里的事件，交给应答该外部会话的渠道所在的 Space；不属于任何外部会话的事件（文档或日历变更）只交给外部会话列表留空的那个渠道所在的 Space（如果有）。
- 事件不会创建 Chat。
- 与消息一样，事件来自 Cohub 之外：Hook 运行的内容不能直接使用连接，只能通过渠道允许的动作操作机器人。
- 外部平台重复投递的同一个事件只触发一次；机器人自己的操作不会触发。

## 边界与常见错误

### 硬性限制与执行边界

- **文件位置：** 仅加载 `.cohub/hooks/` 顶层的 `.yml`、`.yaml` 或 `.json` 文件。
- **体积与超时限制：** `run` 与 `prompt` 文本上限 **64 KB**；`with` JSON 上限 **16 KB**；`on.secret` 最长 **256 个字符**；Webhook HTTP 请求体上限 **64 KB**；`timeoutSecs` 默认 **600 秒**、上限 **1800 秒**；`COHUB_HOOK_FS_PATHS` 最多列出 **100 条路径**。
- **Webhook 限流：** 每个 Space 每分钟最多 **60 次请求**（超限时返回 `429`）。
- **执行模型：** Hook 以 Space 所有者身份运行，没有单独的 Hook 级权限审批步骤，也没有 Hook 级并发上限。执行失败会记录在 `space_hook` 任务结果中，不会自动排队重试。
- **云端工作区加载：** Hook 定义从云端 Space 工作区读取，本地运行时的文件系统不会挂载到云端 Worker。

### 常见错误

| 错误或现象 | 原因 | 处理方式 |
| --- | --- | --- |
| `404 webhook not found` | Space ID 不存在、`<name>` 无效或未定义，或 `on.secret` 缺失/错误（统一返回 `404` 以防探测名称或密钥）。 | 运行 `cohub -s <space> spaces webhooks ls` 确认名称，并核对 `x-cohub-webhook-secret` 请求头或 `?secret=` 参数。 |
| `409 webhook name is ambiguous; rename one of the hook files` | `.cohub/hooks/` 下存在同名不同后缀的多个 Webhook 文件（如 `deploy.yml` 与 `deploy.json`）。 | 重命名或删除其中一个冲突文件。 |
| `400 webhook body must be JSON` / `413 webhook body exceeds 65536 bytes` | 请求体不是合法 JSON 或超过 64 KB。 | 发送 64 KB 以内的合法 JSON（或空请求体）。 |
| `429 too many webhook requests` | 当前 Space 超过每分钟 60 次的 Webhook 限流。 | 降低调用频率并在下一分钟窗口重试。 |
| `unsupported hook schema ...; expected cohub.space-hook.v1` / `exactly one of run, prompt or uses is required` | `schema` 缺失或写错，或者同一文件声明了零个或多个动作。 | 设置 `schema: cohub.space-hook.v1`，并只保留 `run`、`prompt`、`uses` 之一。 |
| `on.labels is only supported for session.turn.finalized` / `on.secret is only supported for webhook` / `on.connections and on.chats are only supported for connection.message and connection.event` / `on.contains is only supported for connection.message` / `on.types is only supported for connection.event` | 在不支持对应过滤器的事件上配置了 `labels`、`secret`、`connections`、`chats` 或 `types`。 | 移除该过滤字段，或切换到对应的 `on.event`。 |
| `unknown on.types <type> …; known: …` | `on.types` 中写了任何连接器都不会发送的类型。 | 使用 [渠道事件](#渠道事件) 中列出的类型。 |
| `cohub spaces channels run` 返回 `This channel does not allow <action>`（403） | 连接的所有者尚未在该渠道上允许这个动作。 | 请所有者在 **Space 设置 → 渠道** 中允许，或运行 `cohub spaces channels set <connection> --action <name...>`。 |
| `connection.message` 或 `connection.event` Hook 中 `cohub connections …` 返回 403 | 处理渠道消息与事件的 Hook 不能直接使用连接。 | 改用 `cohub spaces channels run <connection> <action>` 运行已允许的动作。 |
| `app not found` / `app is not published` / `app actions require a directory app` | `uses` 指向的 App 不存在、未发布或不是目录型 App。 | 发布目标目录型 App，并使用精确的 `username/spaceSlug/appSlug/action` 引用。 |
| 文件变更 Hook 未触发 | 修改的是 `.cohub/**` 下文件、收到了不含路径的纯同步信号，或 Hook 文件放进了 `.cohub/hooks/` 的子目录。 | 将 Hook 文件直接放在 `.cohub/hooks/` 顶层，并核对非 `.cohub/` 文件的 `on.paths` / `on.ignore` / `on.kinds`。 |

## 下一步

- [外部消息渠道](/zh/docs/collaborate/channels) — 接入机器人、把它添加到 Space，并为 `connection.message` 与 `connection.event` Hook 允许动作
- [任务与定时提示](/zh/docs/extend/tasks-and-schedules) — 查看 `space_hook` 任务运行记录并设置基于时间的定时任务
- [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts) — 为 Hook 触发的 Agent 复用规则与 Skills
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 了解工作区文件与 Sandbox 命令执行方式
- [App 开发](/zh/docs/developers/apps) — 构建并发布可供 `uses` 调用的目录型 App Action
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令参考
