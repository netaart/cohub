---
title: 外部消息渠道
description: 在 Cohub 中连接 Discord、飞书 / Lark、微信和 QQ，将渠道绑定到 Space、配置默认模型与 @提及规则，并了解外部会话到 Space Chat 的映射、系统标签与斜杠命令。
seoDescription: 在 Cohub 中配置 Discord、飞书 / Lark、微信和 QQ 四个外部消息渠道，完成账号凭据或扫码绑定、Space 级绑定与模型/@提及策略设置、外部会话到 Space Chat 的映射与 Channel 系统标签、斜杠命令及常见连接错误排查。
---

这页说明如何在 Cohub 中接入 Discord、飞书 / Lark、微信和 QQ 四个外部消息平台，将渠道绑定到指定 Space 以自动映射为 Space Chat 并回传回复，配置默认模型与 `@提及` 规则，以及排查连接健康状态异常。

## 支持的平台

外部渠道采用两步管理机制：先在 **账号设置 → 渠道**（`/settings/channels`）下创建属于个人账号的渠道，再到目标 Space 的 **Space 设置 → 渠道** 中完成绑定。每个渠道同一时间**最多只能绑定到一个 Space**。

Cohub 当前支持四个外部消息平台：

| 平台 | 接入方式 | **新建渠道**（`/settings/channels/new`）表单字段 | 外部平台前置配置 |
| --- | --- | --- | --- |
| **Discord** | Bot Token | **渠道名称**、**Bot Token** | 在 Discord Developer Portal 创建或选择应用，复制 Bot Token，开启 **Message Content Intent**，并通过 OAuth2 `bot` 权限范围邀请进服务器。 |
| **飞书 / Lark** | 应用凭据 | **渠道名称**、**平台**（`飞书` 或 `Lark（国际版）`）、**App ID**、**App Secret** | 在飞书 / Lark 开发者后台创建企业自建应用，开启 Bot 能力，将事件订阅切换为**长连接**并发布应用。 |
| **微信** | 扫码登录 | **渠道名称**，随后点击 **开始微信绑定** | 在 **10 分钟**内打开扫码页，用微信扫码并在手机上确认（如触发校验则输入 6 位验证码）。 |
| **QQ Bot** | 应用凭据 | **渠道名称**、**App ID**、**Client Secret** | 在 QQ 开放平台（`q.qq.com`）创建或选择 Bot，复制 **App ID** 与 **Client Secret**，开启 C2C 与群聊消息事件，并确保 Bot 已具备 QQ WebSocket 网关权限。 |

## 在账号设置中创建渠道

打开 **账号设置 → 渠道**（`/settings/channels`），点击 **添加渠道**（`/settings/channels/new`），按平台填写凭据或扫码：

### Discord

1. 前往 Discord Developer Portal，创建或选择一个应用，进入 **Bot** 页面重置并复制 **Bot Token**。
2. 在同一页面开启 **Message Content Intent**，并通过 OAuth2 `bot` 范围将 Bot 邀请到目标服务器。
3. 回到 Cohub 填写 **渠道名称** 与 **Bot Token**，点击 **保存渠道**。

### 飞书 / Lark

1. 前往飞书或 Lark 开放平台创建**企业自建应用**，在 **凭证与基础信息** 页面复制 **App ID**（格式如 `cli_...`）和 **App Secret**。
2. 开启应用的 **Bot** 能力，将事件订阅方式设为**长连接**，然后发布应用版本。
3. 回到 Cohub 填写 **渠道名称**，在 **平台** 中选择 **飞书** 或 **Lark（国际版）**，粘贴 **App ID** 和 **App Secret**，点击 **保存渠道**。

### 微信

微信渠道通过扫码登录会话创建，不支持手工填 Token：

1. 填写 **渠道名称**（用于在 Cohub 中区分不同渠道），点击 **开始微信绑定**。
2. 系统会启动一个有效期 **10 分钟**的绑定会话，显示倒计时与 **打开扫码页进行绑定** 按钮。
3. 打开扫码页并用微信扫描二维码，在手机端确认授权。
4. 若微信端提示安全校验，在页面输入微信中显示的 **6 位验证码** 并点击 **继续**。
5. 确认完成后渠道自动保存并跳回 `/settings/channels`。如果重新扫描已接入的同一个微信账号，系统会刷新其凭据而不会重复新建记录。

### QQ Bot

1. 前往 QQ 开放平台（`q.qq.com`）创建或选择 Bot，打开 **开发者设置**。
2. 复制 **App ID** 与 **Client Secret**，并开启 C2C 私聊与群聊的消息事件。
3. 回到 Cohub 填写 **渠道名称**、**App ID** 和 **Client Secret**，点击 **保存渠道**。

## 将渠道绑定到 Space 并配置规则

新建完成的渠道默认处于 **未绑定** 状态，不会收发消息。需要由 Space `host` 绑定到具体 Space：

1. 进入 **Space 设置 → 渠道**（绑定、修改配置与解绑需要 `channel.manage` 权限，仅 `host` 拥有；`builder` 仅具备只读 `channel.view`）。
2. 在 **选择渠道…** 下拉框中选中你账号下未绑定的渠道，点击 **绑定**。
3. 绑定后可在该渠道条目下直接配置运行选项：
   - **默认模型：** 选择通过该渠道进入的消息默认使用的模型；外部对话内仍可通过 `/model` 单独覆盖。
   - **Discord 提及规则：** 默认勾选 **在 Discord 服务器频道中需要 @提及**（`requireMentionInGuild: true`）；私信（DM）无需 `@提及` 即可触发。
   - **飞书 / Lark 提及规则：** 默认勾选 **在飞书群组中需要 @提及**（`requireMentionInGroup: true`）；单聊（`p2p`）无需 `@提及` 即可触发。
   - **QQ Bot 提及规则：** 群聊默认需要 `@提及`（通过 `GROUP_AT_MESSAGE_CREATE` 或显式 `@Bot` 触发）；C2C 私聊直接触发。

### 连接健康状态

**账号设置 → 渠道** 与 **Space 设置 → 渠道** 都会实时展示每个绑定渠道的网关健康状态：

- **未绑定**（`unbound`）— 已保存到账号，尚未绑定到任何 Space。
- **连接中**（`connecting`）— 绑定已下发至网关，正在建立外部平台连接。
- **就绪**（`ready`）— 连接正常，可收发消息。
- **已降级**（`degraded`）— 连接存在告警或部分异常，行内会展示错误说明。
- **错误**（`error`）— 连接失败（常见原因码：`invalid_credentials`、`auth_failed`、`permission`、`network`、`rate_limit`、`provider_error`）。
- **已停止**（`stopped`）— 网关侧连接已停止。

### 解除绑定与删除渠道

- 要停止向某个 Space 转发消息，在 **Space 设置 → 渠道** 中点击 **解除绑定**，系统会立即删除绑定关系并从网关断开连接。
- 要彻底删除渠道，必须先在对应 Space 解除绑定，再回到 **账号设置 → 渠道** 点击 **删除渠道**。

## 外部消息如何映射为 Space Chat、回复与系统标签

### 会话到 Space Chat 的映射

外部消息抵达已绑定渠道后，网关按平台规则生成绑定键（`bindingKey`），将每段外部会话稳定映射到一条独立的 Space Chat（`spaceSessionBindings`）：

- **Discord：** 每个服务器频道、子区（Thread）或私信各自对应一条 Space Chat；新建 Thread（`ThreadCreate`）时可自动预创建绑定会话。
- **飞书 / Lark：** 每个群聊或单聊（`chat_id`）对应一条 Space Chat；带显式话题线程（`thread_id`）的消息映射到独立 Space Chat（`feishu:conversation:<chatId>:<threadId>`），且回复会自动发回原话题内。
- **微信：** 每位联系人的单聊对应一条 Space Chat（`wechat:<accountId>:dm:<fromUserId>`）。
- **QQ Bot：** 每个 C2C 私聊用户或 QQ 群各自对应一条 Space Chat。

执行与回复规则：

- 入站消息以**渠道所有者**的 Cohub 身份在目标 Space 中执行，要求该所有者在 Space 中具备 `session.prompt.fullaccess` 权限。
- 外部平台重复投递的同一消息 ID 会通过 `providerMessageRefs` 自动去重。
- 入站消息的模型选择优先级为：当前外部会话通过 `/model` 指定的模型 → 渠道绑定的默认模型 → Space/平台默认模型。
- Agent 生成的回复与错误信息会原路回传到对应的外部会话（在平台支持时自动回复到原线程或原消息）。

### 自动挂载的系统标签

通过外部渠道自动创建的 Space Chat，会被系统自动打上只读的层级系统标签，统一归类在根标签 **`Channel`** 下：

- 根系统标签：`Channel`（`systemKey: "session-channel:root"`）
- 子系统标签：`Channel/<channelId>`（`systemKey: "session-channel:<channelId>"`，`source: "system"`）

你可以直接在 Space 侧栏按渠道系统标签筛选来自不同外部平台的对话。系统标签受保护（`source: "system"`），普通用户不能重命名、删除、调整排序或从 Chat 上摘除。

### 外部聊天内的斜杠命令

在已接入的外部平台聊天窗口中，可以直接发送以下内置斜杠命令（群聊中在 `@Bot` 之后发送同样生效）：

| 命令 | 作用 |
| --- | --- |
| `/help` | 返回可用命令与用法说明 |
| `/new` | 为当前外部会话新建一条全新的 Space Chat（自动继承相同的 `Channel/<channelId>` 系统标签并切换会话绑定） |
| `/status` | 返回当前绑定 Space Chat 的状态、Web 访问链接与上下文 Token 用量 |
| `/model [provider/model_id]` | 不带参数时查看当前模型及全部可用（非隐藏）模型列表；带 `provider/model_id` 时切换当前会话模型 |
| `/models` | 列出可用模型（`/model` 的别名） |

## 边界与常见报错

- **一个渠道只能绑定一个 Space（HTTP 409）：** 尝试将已绑定渠道再次绑定到其他 Space 会返回 `channel is already bound to another space`，需先从原 Space 解绑。
- **已绑定渠道不可直接删除（HTTP 409）：** 删除仍处于绑定状态的渠道会返回 `channel is bound to a space`（界面提示先解除与 Space 的绑定再删除）。
- **仅可绑定本人名下的渠道（HTTP 403）：** 除需具备目标 Space 的 `channel.manage`（`host`）权限外，待绑定渠道也必须属于当前操作账号（否则返回 `channel not owned by you`）。
- **成员降级或移除会自动解绑渠道：** 当渠道所有者在 Space 中被降级为更低角色或被移出成员列表时，其名下绑定到该 Space 的所有渠道会立即解绑并从网关断开。
- **所有者失去写权限或计费拦截：** 若渠道所有者不再拥有该 Space 的 `session.prompt.fullaccess` 权限，入站消息会被忽略；若触发计费拦截，网关会直接向外部会话回复计费提示消息。
- **微信扫码超时与验证码限制：**
  - 每次扫码登录会话有效期为 **10 分钟**，超时后需重新发起（`QR code expired. Generate a new one.`）。
  - 若 6 位验证码连续输错触发 `verify_code_blocked`，当前登录会话会失效，需稍后重试。
  - 微信渠道不能通过手工提交凭据接口创建（`Create WeChat channels through the QR login flow.`）。
- **常见平台配置遗漏：**
  - **Discord：** 未开启 **Message Content Intent** 或缺少服务器权限会导致读不到消息或回复失败；勾选 **在 Discord 服务器频道中需要 @提及** 时，服务器频道内未 `@Bot` 的消息会被忽略。
  - **飞书 / Lark：** 国际版 Lark 错选成飞书（或反之）、未开启 Bot 能力、未使用**长连接**事件订阅或应用未发布，均会导致 `auth_failed` 或收不到消息。
  - **QQ Bot：** 未开通 QQ 开放平台 WebSocket 网关权限或未开启 C2C / 群聊消息事件会导致无法连上网关或无消息触发。

## 下一步

- [成员、邀请与权限](/zh/docs/collaborate/members-and-access) — 了解 `host` / `builder` / `guest` 权限边界，包括 `channel.manage` 与成员降级自动解绑规则
- [Spaces](/zh/docs/workspace/spaces) — 管理 Space 设置、环境变量与 Sandbox 配置
- [Chats](/zh/docs/workspace/chats) — 使用系统标签筛选对话、查看轮次记录、分叉与公开分享会话
- [产品地图](/zh/docs/learn/product-map) — 查看外部消息渠道与 Spaces、Apps、画板及本地 Runtime 的整体关系
