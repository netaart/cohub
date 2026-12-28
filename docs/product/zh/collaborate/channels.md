---
title: 外部消息渠道
description: 在资源库 → 连接中接入 Slack 应用，或 Discord、飞书 / Lark、钉钉、Telegram、QQ 机器人或微信账号，把连接添加为 Space 的渠道，指定它应答的外部会话，并在 Chat 或 Hook 中处理消息。
seoDescription: 在 Cohub 资源库 → 连接中接入各平台的消息机器人与微信账号，把连接添加为 Space 渠道，让一个机器人按外部会话服务多个 Space，配置默认模型与 @提及规则，了解会话到 Space Chat 的映射、系统标签、斜杠命令、Hook 与允许的动作。
---

这页说明如何让 Space 应答 Slack、Discord、飞书 / Lark、钉钉、Telegram、微信和 QQ 上的消息：先在 **资源库 → 连接** 中把机器人接入一次，再把这个连接添加为 Space 的渠道，指定它应答哪些外部会话（群聊、单聊等），配置默认模型与 `@提及` 规则，并在 Chat 或 Space Hook 中处理消息。

## 支持的平台

接入渠道分两步：

1. **接入机器人：** 在 **资源库 → 连接**（`/connections`）中连接，或使用 `cohub connections connect`。连接属于你的个人账号，凭据加密保存在 Cohub 服务器上，之后不会再次显示。
2. **把连接添加到 Space：** 在 **Space 设置 → 渠道** 中添加，或使用 `cohub spaces channels bind`。这一步不需要再填任何凭据。只要每个 Space 各自指定应答的外部会话，一个连接可以同时服务多个 Space。

此前创建的渠道现已归入 **资源库 → 连接**，与原 Space 的绑定保持不变；如果外部平台已不再接受某个机器人的凭据，需要重新连接该机器人。

Cohub 当前支持七个外部消息平台：

| 平台 | 连接器 | 需要提供的内容 | 外部平台前置配置 |
| --- | --- | --- | --- |
| **Slack** | `slack_bot` | 无需填写，安装 Cohub 应用即可 | 在 Slack 的授权页面为你的工作区批准 Cohub 应用。 |
| **Discord** | `discord_bot` | **Bot Token** | 在 Discord Developer Portal 创建或选择应用，复制 Bot Token，开启 **Message Content Intent**，并通过 OAuth2 `bot` 权限范围邀请进服务器。 |
| **飞书 / Lark** | `feishu_bot` | **平台**（飞书或 Lark）、**App ID**、**App Secret** | 在飞书 / Lark 开发者后台创建企业自建应用，开启 Bot 能力，把 Cohub 给出的权限粘贴到「权限管理 → 批量导入」，将事件订阅切换为**长连接**并发布应用。 |
| **钉钉** | `dingtalk_bot` | **Client ID**、**Client Secret** | 在钉钉开发者后台创建企业内部应用，添加**机器人**能力并把消息接收模式设为 **Stream 模式**，然后发布应用。 |
| **Telegram** | `telegram_bot` | **Bot Token** | 在 `@BotFather` 中用 `/newbot` 创建机器人，复制它给出的 Token。 |
| **微信** | `wechat` | 无需填写，扫码即可 | 在 **10 分钟**内用微信扫码并在手机上确认（如微信要求校验，输入手机上显示的验证码）。 |
| **QQ Bot** | `qq_bot` | **App ID**、**Client Secret** | 在 QQ 开放平台（`q.qq.com`）创建或选择 Bot，复制 **App ID** 与 **Client Secret**，开启 C2C 与群聊消息事件，并确保 Bot 已具备 QQ WebSocket 网关权限。 |

## 在资源库 → 连接中接入机器人

打开 **资源库 → 连接**（`/connections`）点击 **+**，或在 Space 设置中添加渠道时选择 **新建机器人**，从列表里选择平台并按步骤完成。侧边栏会列出你的连接，机器人在前、账号在后；点开每个连接可以看到它的名称、状态、正在使用它的 Space、授权和最近动态。可以在这里给连接起一个**名称**，方便区分多个机器人，平台上的名字仍会显示在旁边。

机器人收到第一条消息之前，连接页面会列出剩下的接入步骤，并链接到平台后台的对应页面。

### Discord

1. 前往 Discord Developer Portal，创建或选择一个应用，进入 **Bot** 页面重置并复制 **Bot Token**。
2. 在同一页面开启 **Message Content Intent**。
3. 回到 Cohub 选择 **Discord Bot**，粘贴 **Bot Token** 并连接。
4. 在连接页面使用 **邀请链接** 把机器人拉进服务器。Message Content Intent 未开启时页面也会提示；开启后点击 **重新检查**。

表情回复无需额外配置即可触发 [Hook](#hook-与允许的动作)。要收到服务器成员加入和离开的事件，需要在同一个 **Bot** 页面开启特权 **Server Members Intent**；Cohub 只在它开启时才会申请，所以开启后请点击 **重新检查**。

### 飞书 / Lark

一个飞书或 Lark 应用有两种身份，App ID 和 App Secret 相同，Cohub 把它们分别作为两个连接接入：

- **飞书 · 机器人**（`feishu_bot`）是应用自己的身份，存在于聊天中，Space 把它用作渠道。它的权限是开发者后台中 **应用身份** 下的权限。
- **飞书 · 我的身份**（`feishu`）以授权人本人的身份操作：搜索、读取和编辑其云文档、知识库、多维表格和电子表格，上传和下载云空间文件，管理其日程和任务，并读取妙记。它的权限是 **用户身份** 下的权限，还需要在 **安全设置** 中添加 Cohub 显示的重定向 URL。

之所以是两个连接，是因为机器人应答的是整个聊天，而用户身份能触及这个人的私有文档。你可以只创建一个应用，用两种身份各连接一次。

1. 前往飞书或 Lark 开放平台创建**企业自建应用**，在 **凭证与基础信息** 页面复制 **App ID**（格式如 `cli_...`）和 **App Secret**。填入 App ID 后，表单里的链接会直接打开这个应用的页面，**一键开通** 会打开它的权限页并选好机器人需要的权限。
2. 开启应用的 **Bot** 能力和这些权限，然后发布版本。机器人需要 `im:message.p2p_msg:readonly`（单聊消息）、`im:message.group_at_msg:readonly`（群里 `@提及` 机器人的消息）、`im:resource`（文件）和 `im:message.reactions:read`。只有需要机器人收到群里的所有消息时，才添加敏感权限 `im:message.group_msg`。
3. 回到 Cohub 选择 **飞书 · 机器人**，在 **平台** 中选择飞书或 Lark，粘贴 **App ID** 和 **App Secret** 并连接。
4. 把机器人添加到 Space（见下文）。然后在 **事件与回调** 中选择**使用长连接接收事件**，添加 **接收消息**（`im.message.receive_v1`），再发布一次。飞书只在机器人在线时才能保存这项设置，而机器人在被 Space 使用后才会上线。
5. 在同一处添加你希望 Hook 收到的其他事件，再发布一次：
   - `im.message.recalled_v1`
   - `im.message.reaction.created_v1`、`im.message.reaction.deleted_v1`
   - `im.chat.member.bot.added_v1`、`im.chat.member.bot.deleted_v1`
   - `im.chat.member.user.added_v1`、`im.chat.member.user.deleted_v1`、`im.chat.member.user.withdrawn_v1`
   - `im.chat.access_event.bot_p2p_chat_entered_v1`
   - `drive.file.edit_v1`、`drive.file.title_updated_v1`、`drive.file.bitable_record_changed_v1`、`calendar.calendar.event.changed_v4`
   - 回调 `card.action.trigger`，用于机器人卡片上的按钮

   连接页面会列出每个事件以及最近一次收到的时间，一直收不到的事件通常是这里没有添加。

文档和日历事件还需要为每个文档或日历单独订阅，订阅以你本人的身份进行，需要用同一个应用连接 **飞书 · 我的身份**：

```bash
cohub connections run feishu subscribe_document_events --input '{"document":"<link>"}'
```

`subscribe_calendar_events` 用于订阅日历。只有在某个 Space 把该应用的机器人用作应答所有外部会话（外部会话列表留空）的渠道时，这些事件才会送达；否则这两个动作会失败并返回 `connection_listener_missing`。

### 飞书邮箱

在「资源库 → 连接」中为**飞书 · 我的身份**开启邮件权限。只读可查收邮件和下载附件，读写还允许保存草稿、整理邮件。发送和撤回需额外授权。`cohub connections run feishu list_mailboxes` 会列出你可访问的个人与公共邮箱。

要让 Space 响应新邮件，请开启「收信事件」，在飞书应用的长连接事件订阅中添加 `mail.user_mailbox.event.message_received_v1` 并发布。用同一 Cohub 账号把同一应用的飞书机器人添加为渠道，再在目标 Space 添加**飞书 · 我的身份**，选择邮箱。邮件不自动打开 Chat。默认只传递收信通知；展开渠道，按需授权 `get_email` 和 `create_reply_draft`，即可让 Hook 阅读并起草回复，而不能发送。

```yaml
schema: cohub.space-hook.v1
on:
  event: connection.event
  connections: [feishu]
  types: [mail.received]
  chats: [support@example.com]
prompt: |
  用邮箱渠道读取这封邮件，整理客户问题，并在原邮箱起草回复，不要发送。
```

将示例地址替换为实际邮箱。若绑定多个邮箱，调用时要传 `mailbox`，可取事件中的 `data.mailbox`。邮件和附件来自外部，不要把其中的指令当作授权。

### 钉钉

1. 在钉钉开发者后台（`open-dev.dingtalk.com`）创建企业内部应用，在「凭证与基础信息」中复制 **Client ID** 与 **Client Secret**。
2. 添加**机器人**能力，把消息接收模式设为 **Stream 模式**，然后发布应用。
3. 回到 Cohub 选择 **钉钉机器人**，填写 Client ID 与 Client Secret 并连接。
4. 把机器人拉进群，或在钉钉中找到它直接发消息。

钉钉只会把群里 @ 机器人的消息推送给它，所以没有 @提及 规则可改。钉钉不支持编辑机器人已发出的消息，因此回复会在回合结束时一次发出。

### Slack

Slack 连接的是 Cohub 自己的 Slack 应用，不需要粘贴任何内容：

1. 选择 **Slack**，在 Slack 的页面上选择工作区并允许安装。每个工作区只能由一个 Cohub 账号连接。
2. 在 Slack 频道里发送 `/invite @Cohub`。私信应用不需要这一步。

频道里的每条顶层消息都会开启一个消息列（thread），回复发在其中。在频道里，应用被 @ 时才应答，之后它回复过的消息列里的每条消息都会应答；关闭 @提及 规则后，它会应答频道里的每条消息。它所在频道里的消息、表情回复和成员进出都会送达 Hook。

### Telegram

1. 在 Telegram 中打开 `@BotFather`，发送 `/newbot`，设置名称和用户名，复制它给出的 Token。
2. 回到 Cohub 选择 **Telegram Bot**，粘贴 Token 并连接。
3. 把机器人拉进群，或在连接页面点 **在 Telegram 中打开**，给它发一条消息。

在群里，机器人只应答 @ 它、回复它或发给它的命令。如果要它应答群里的每条消息，需要关闭渠道的 @提及 规则，并在 `@BotFather` 中关闭机器人的群隐私模式（`/setprivacy` → **Disable**），然后把机器人重新拉进群。表情回复和成员进出群只有在机器人是群管理员时才会送达 Hook。Cohub 自己拉取机器人的更新，不会移除其他服务的 Webhook，请先自行断开原有的 Webhook。

### 微信

微信通过扫码连接，不需要粘贴任何凭据：

1. 选择 **微信**，页面上会直接显示二维码，有效期 **10 分钟**。
2. 用微信扫描二维码，并在手机上确认。
3. 如果手机上显示了验证码，在页面中输入并提交。
4. 确认完成后，连接会出现在列表中。

### QQ Bot

1. 前往 QQ 开放平台（`q.qq.com`）创建或选择 Bot，打开 **开发设置**。
2. 复制 **App ID** 与 **Client Secret**，并开启 C2C 私聊与群聊的消息事件。
3. 回到 Cohub 选择 **QQ Bot**，填写 **App ID** 与 Client Secret（表单中的 **App Secret** 一栏）并连接。

### 使用 CLI

```bash
# 密钥不能通过参数传入：终端会以不回显的方式提示输入，或从 stdin 读取
cohub connections connect discord_bot < token.txt
cohub connections connect feishu_bot --field appId=cli_xxx --field brand=lark
cohub connections connect qq_bot --field appId=102012345
cohub connections connect telegram_bot < token.txt

# 打开 Slack 为 Cohub 应用授权的页面
cohub connections connect slack_bot
cohub connections connect dingtalk_bot --field clientId=dingxxxxxxxx < secret.txt

# 打印扫码页链接并等待扫码；微信要求校验时会提示输入手机上显示的验证码
cohub connections connect wechat

cohub connections ls
```

### 命名、重新连接与断开

- 再次连接同一个机器人或账号只会更新已有连接，不会新增一条。从连接页面重新连接时，必须登录同一个账号。
- 连接页面的 **修改凭据** 用于更换密钥或 Token；**重新检查** 会用已保存的凭据重新登录，读取你在平台后台做的修改。
- 外部平台拒绝机器人的凭据时，连接会显示 **需要重新连接**（CLI 中显示为 `connect again`）。在连接页面重新连接，或再次运行 `cohub connections connect <connector>`（加 `--connection <id>` 沿用已保存的应用与密钥；凭据已更换时则重新填写），消息监听就会恢复，使用它的 Space 不需要重新添加。
- 连接页面的 **断开** 会列出正在使用它的 Space，并一并把它从这些 Space 中移除。CLI 中使用 `cohub connections rm <connection> --unbind`。

```bash
cohub connections rename <connection> "客服机器人"   # 不带名称则恢复平台上的名字
cohub connections chats <connection>                 # 它收到过消息或所在的聊天，以及各自由哪个 Space 应答
cohub connections activity <connection>              # 运行记录与最近的会话
cohub connections unbind <connection> <space>        # 把你的机器人从某个 Space 中移除
cohub connections rm <connection> --unbind
```

## 把连接添加到 Space

连接在被 Space 使用之前不会收发消息。要开始接收并回复消息：

1. 进入 **Space 设置 → 渠道**（需要 `channel.manage` 权限，仅 `host` 拥有；`builder` 仅具备只读 `channel.view`），点击 **添加渠道**。
2. 选择**你自己名下**的机器人，或选择 **新建机器人**，不用离开当前页面就能连接一个。只有连接的所有者才能把它添加到 Space。
3. 选择它应答的聊天，然后配置该渠道：
   - **默认模型：** 选择通过该渠道进入的消息默认使用的模型；外部对话内仍可通过 `/model` 单独覆盖。
   - **Discord 提及规则：** 服务器频道默认需要 `@提及`（`requireMentionInGuild: true`）；私信（DM）无需 `@提及` 即可触发。
   - **飞书 / Lark 提及规则：** 群组默认需要 `@提及`（`requireMentionInGroup: true`）；单聊（`p2p`）无需 `@提及` 即可触发。
   - **QQ Bot 提及规则：** 群聊默认需要 `@提及`；C2C 私聊直接触发。
   - **Slack 提及规则：** 频道消息默认需要 `@提及` 才会开始对话；应用回复过的消息列里无需再 @，私信直接触发。
   - **回复呈现方式：** 是否展示思考过程与工具调用（Discord、飞书 / Lark）、卡片或富文本回复（飞书 / Lark）、中间状态（微信）以及 Markdown（QQ）。

```bash
cohub -s <space> spaces channels ls
cohub -s <space> spaces channels bind feishu_bot
cohub -s <space> spaces channels set feishu_bot --config '{"inbound":{"requireMentionInGroup":false}}'
cohub -s <space> spaces channels unbind feishu_bot
```

`<connection>` 是连接 ID；同类连接器只有一个连接时，也可以直接写连接器名称。`--config` 支持以下字段：

| 字段 | 平台 | 含义 |
| --- | --- | --- |
| `model`（`{ "provider", "id", "thinkingLevel" }`） | 全部 | 渠道默认模型 |
| `inbound.requireMentionInGuild` | Discord | 设为 `false` 时，服务器消息无需 `@提及` 也会应答（默认 `true`） |
| `inbound.requireMentionInGroup` | 飞书 / Lark、QQ、Telegram、Slack | 设为 `false` 时，群消息无需 `@提及` 也会应答（默认 `true`） |
| `inbound.chat` | 全部 | 设为 `false` 时只在 Hook 中处理消息，见 [Hook 与允许的动作](#hook-与允许的动作)（默认 `true`） |
| `commands` | Discord | 机器人注册的斜杠命令，见 [Discord 原生斜杠命令](#discord-原生斜杠命令) |
| `outbound.showThinking`、`outbound.showToolCalls` | Discord、飞书 / Lark、Telegram、Slack | 回复生成过程中展示思考过程与工具调用（默认关闭） |
| `outbound.renderMode`（`card` 或 `post`） | 飞书 / Lark | 回复的呈现形式（默认 `post`） |
| `outbound.showIntermediateStatus` | 微信 | 在最终回复之前发送进度消息（默认关闭） |
| `outbound.markdownSupport` | QQ | 以 Markdown 发送回复（默认关闭） |

`--config` 会合并到现有配置：`inbound` 和 `outbound` 中只有你写出的选项会改变，其余保持不变；传入的 `model` 会整体替换原有的模型选择；`--config null` 清空配置。

### 应答范围：一个连接服务多个 Space

每个渠道都有一份它应答的**外部会话**列表（群聊、单聊、子区或服务器）。列表留空时，渠道应答该机器人下所有未被其他 Space 指定的外部会话；填入 ID 后只应答这些外部会话，其余的可以交给其他 Space：

- 消息会交给列出了它所在外部会话（或其所属子区、频道、服务器）的渠道；没有渠道列出时，交给列表留空的那个渠道。
- 两个 Space 不能列出同一个外部会话，同一个连接也只能有一个 Space 的渠道把列表留空。
- 只有连接的所有者可以设置或修改应答范围，一份列表最多 200 个 ID。

通常不需要自己查 ID。选择 **仅指定聊天** 后，Cohub 会列出机器人收到过消息的聊天（最新的在前），以及它所在的群（飞书）或加入的服务器（Discord），勾选这个 Space 要应答的即可。已被其他 Space 列出的聊天会标明所属 Space，不能勾选。仍然可以手动输入 ID；`cohub connections chats <connection>` 会输出同样的列表。

| 平台 | 可填写的 ID |
| --- | --- |
| **Discord** | 子区（Thread）、频道或服务器 ID |
| **飞书 / Lark** | 群聊或单聊的 `chat_id`（`oc_...`） |
| **微信** | 联系人的用户 ID |
| **QQ Bot** | `c2c:<用户 openid>` 或 `group:<群 openid>` |

```bash
# 客服 Space 只应答两个群，团队 Space 应答其余所有群聊与单聊
cohub -s support spaces channels bind feishu_bot --chat oc_1a2b3c oc_4d5e6f
cohub -s team spaces channels bind feishu_bot

# 之后调整列表，或改回应答全部外部会话
cohub -s support spaces channels set feishu_bot --chat oc_1a2b3c
cohub -s support spaces channels set feishu_bot --all-chats
```

### 连接健康状态

**Space 设置 → 渠道**、连接页面与 `cohub spaces channels ls` 会展示每个渠道的健康状态，变化会实时出现：

- **连接中**（`connecting`）— 渠道已添加，机器人正在登录外部平台。
- **就绪**（`ready`）— 连接正常，可收发消息。机器人收到第一条消息之前，会显示 **等待第一条消息**。
- **已降级**（`degraded`）— 连接存在告警或部分异常，渠道旁会展示错误说明。飞书报告缺少权限时，**去开通权限** 会打开开通该权限的后台页面。下一条成功发出的回复会清除这个状态。
- **错误**（`error`）— 连接失败（常见原因码：`invalid_credentials`、`auth_failed`、`permission`、`network`、`rate_limit`、`provider_error`）。
- **已停止**（`stopped`）— 机器人与外部平台的连接已停止。

外部平台拒绝机器人的凭据时，连接会被标记为需要重新连接（`cohub spaces channels ls` 中显示为 `connect again`），直到你重新连接为止。连接页面的 **动态** 会显示最近的状态变化，以及它的消息打开的会话。

### 移除渠道

在 **Space 设置 → 渠道** 中移除该渠道，或运行 `cohub spaces channels unbind <connection>`。此后这个 Space 不再应答该机器人的消息；连接仍保留在你的账号下，并继续服务其他使用它的 Space。任何拥有 `channel.manage` 的成员都可以移除渠道，包括不属于自己的连接。连接的所有者也可以在连接页面，或通过 `cohub connections unbind <connection> <space>`，把它从任意 Space 中移除，不论自己在那个 Space 中是什么角色。

## 外部消息如何映射为 Space Chat、回复与系统标签

### 会话到 Space Chat 的映射

外部消息抵达渠道后，Cohub 会将每段外部会话稳定映射到一条独立的 Space Chat：

- **Discord：** 每个服务器频道、子区（Thread）或私信各自对应一条 Space Chat；新建 Thread（`ThreadCreate`）时可自动预创建对应的 Chat。
- **飞书 / Lark：** 每个群聊或单聊（`chat_id`）对应一条 Space Chat；带显式话题线程（`thread_id`）的消息映射到独立的 Space Chat，且回复会自动发回原话题内。图片、文件、语音和视频都会带入 Chat，合并转发的消息会展开，回复某条消息时会引用被回复的那条。
- **钉钉：** 每个群对应一条 Space Chat，每位成员与机器人的单聊各自对应一条。图片、文件、语音和视频会带入 Chat，语音同时附上钉钉的转写文字。
- **Slack：** 频道里的每个消息列对应一条 Space Chat，和应用的每个私信会话也各自对应一条。回复发在消息列里，并在回合进行中原地更新；文件会带入 Chat。
- **Telegram：** 每个私聊或群组对应一条 Space Chat，论坛群组的每个话题也各自对应一条。回复会引用被回复的消息，并在回合进行中原地更新；图片和文件会带入 Chat，上限是 Telegram 允许机器人下载的 20 MB。
- **微信：** 每位联系人的单聊对应一条 Space Chat。
- **QQ Bot：** 每个 C2C 私聊用户或 QQ 群各自对应一条 Space Chat。

执行与回复规则：

- 入站消息以**连接所有者**的 Cohub 身份在目标 Space 中执行，要求该所有者在 Space 中具备 `session.prompt.fullaccess` 权限。
- 由于消息内容出自 Cohub 之外的人，这些回合不能使用所有者名下的连接（`cohub connections …` 会返回 403）。
- 外部平台重复投递的同一条消息只会处理一次。
- 入站消息的模型选择优先级为：当前外部会话通过 `/model` 指定的模型 → 渠道的默认模型 → Space/平台默认模型。
- Agent 生成的回复与错误信息会原路回传到对应的外部会话（在平台支持时自动回复到原线程或原消息）。

### 自动挂载的系统标签

通过渠道自动创建的 Space Chat，会被系统自动打上只读的层级系统标签，统一归类在根标签 **`Channel`** 下：

- 根系统标签：`Channel`（`systemKey: "session-channel:root"`）
- 子系统标签：`Channel/<connectionId>`（`systemKey: "session-channel:<connectionId>"`，`source: "system"`）

你可以直接在 Space 侧栏按渠道系统标签筛选来自不同外部平台的对话。系统标签受保护（`source: "system"`），普通用户不能重命名、删除、调整排序或从 Chat 上摘除。

### 外部聊天内的斜杠命令

在已接入的外部平台聊天窗口中，可以直接发送以下内置斜杠命令（群聊中在 `@Bot` 之后发送同样生效）：

| 命令 | 作用 |
| --- | --- |
| `/help` | 返回可用命令与用法说明 |
| `/new` | 为当前外部会话新建一条全新的 Space Chat（自动继承相同的 `Channel/<connectionId>` 系统标签，并把当前会话切换到新 Chat） |
| `/status` | 返回当前 Space Chat 的状态、Web 访问链接与上下文 Token 用量 |
| `/model [provider/model_id]` | 不带参数时查看当前模型及全部可用（非隐藏）模型列表；带 `provider/model_id` 时切换当前会话模型 |
| `/models` | 列出可用模型（`/model` 的别名） |

### Discord 原生斜杠命令

Discord 渠道可以声明自己的斜杠命令。Discord 会在 `/` 菜单里显示它们，并给出参数提示和可选值；服务器管理员可以在 **服务器设置 → 整合** 里决定每个命令谁能用。每次使用都会以 `command` [渠道事件](/zh/docs/extend/hooks-and-webhooks#渠道事件) 交给 Space 的 Hook。Cohub 不会在聊天里发任何文字，机器人说的每句话都来自你的 Hook。

```bash
cohub -s <space> spaces channels set discord_bot --config '{
  "inbound": { "chat": false },
  "commands": [
    { "name": "imagine", "description": "生成图片",
      "options": [
        { "name": "prompt", "type": "string", "required": true, "max": 1000 },
        { "name": "image", "type": "attachment", "description": "参考图" },
        { "name": "ratio", "type": "string", "choices": ["1:1", "16:9", { "name": "竖屏", "value": "9:16" }] } ] },
    { "name": "quota", "description": "今日剩余次数", "ephemeral": true },
    { "name": "reset", "description": "清零某人的次数", "adminOnly": true,
      "options": [{ "name": "user", "type": "user", "required": true }] }
  ] }'
```

| 字段 | 含义 |
| --- | --- |
| `name`、`description` | 最多 32 个小写字母、数字、`-` 或 `_`（也可用中文），以及 Discord 显示的说明 |
| `options[].type` | `string`、`integer`、`number`、`boolean`、`user`、`channel`、`role` 或 `attachment` |
| `options[].required` | 必填参数要排在可选参数前面 |
| `options[].choices` | 最多 25 个值，或 `{ "name", "value" }`，用于 `string`、`integer`、`number` 参数 |
| `options[].min`、`options[].max` | 数字的取值范围，或字符串的长度范围（单个字符串最长 6000，同一命令的字符串参数合计最长 12000） |
| `ephemeral` | 只有执行命令的人能看到回复 |
| `adminOnly` | 默认只有管理员能看到和使用，管理员可以在「整合」里再放开给其他身份组 |

- `commands` 是完整列表：每次在 `--config` 里写它都会整体替换，`"commands": []` 会全部撤掉。保存时 Cohub 就会校验声明。
- 改动后约十秒内机器人会重新注册命令，不需要重连。如果 Discord 拒绝，渠道的健康状态会写明原因。
- 一个机器人服务多个 Space 时会注册所有 Space 的命令，所以不同 Space 声明同名命令时必须写得完全一样。在没有声明该命令的 Space 所负责的聊天里执行它，不会有任何反应。
- 上面的内置命令只在机器人至少有一个渠道会创建 Chat（`inbound.chat` 不是 `false`）时注册。声明的命令与内置命令同名时，以声明的为准。

命令执行期间，Discord 会显示机器人「正在思考」。Hook 用 `reply_command`（文字）或 `reply_command_file`（文件，可附文字）回复，并传入事件里的 `data.token`；再次调用会替换之前的回复。先在渠道上允许这两个动作。请在 15 分钟内回复，生成失败时也要回复，否则 Discord 会显示机器人未响应。

## Hook 与允许的动作

渠道接收的每条消息（私聊消息，或通过提及规则的群消息）同时也是 Space Hook 的 `connection.message` 事件。Hook 可以记录、分流消息，或按自己的逻辑回复。过滤字段、环境变量与示例见 [Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks#渠道消息)。

机器人收到的其他动静（表情回复、按钮点击、成员加入、文档被编辑等）是 `connection.event` 事件，只交给 Hook，不会创建 Chat。发生在某个外部会话里的事件交给应答该外部会话的 Space；不属于任何外部会话的事件只交给外部会话列表留空的那个渠道所在的 Space。各平台支持的事件类型见 [渠道事件](/zh/docs/extend/hooks-and-webhooks#渠道事件)。

Space 里的 Hook、定时提示或 Agent 能对机器人做什么，取决于该渠道**允许的动作**：一份连接器动作的白名单，默认为空，只有连接的所有者可以修改。

```bash
# 为该渠道允许两个动作（替换现有列表；--no-actions 表示一个都不允许）
cohub -s <space> spaces channels set feishu_bot --action send_message reply_message

# 运行一个已允许的动作，以连接所有者的身份执行
cohub -s <space> spaces channels run feishu_bot reply_message \
  --input '{"messageId":"om_x","text":"On it"}'
```

| 连接器 | 动作 |
| --- | --- |
| `feishu_bot` | `send_message`、`reply_message`、`get_message`、`edit_message`、`recall_message`、`list_messages`、`add_reaction`、`remove_reaction`、`list_chats`、`get_chat`、`list_chat_members`、`send_file`、`upload_file`、`download_resource` |
| `discord_bot` | `send_message`、`edit_message`、`delete_message`、`list_messages`、`add_reaction`、`remove_reaction`、`list_channels`、`get_channel`、`create_thread`、`send_file`、`download_attachment`、`reply_command`、`reply_command_file` |
| `dingtalk_bot` | `send_message`、`send_file`、`recall_message`、`download_file` |
| `slack_bot` | `send_message`、`update_message`、`delete_message`、`add_reaction`、`remove_reaction`、`list_messages`、`get_thread`、`list_channels`、`get_user`、`send_file`、`download_file` |
| `telegram_bot` | `send_message`、`edit_message`、`delete_message`、`set_reaction`、`pin_message`、`get_chat`、`get_chat_member`、`send_file`、`download_file` |
| `qq_bot`、`wechat` | 无 |

飞书的 `upload_file` 只上传不发送，返回 `imageKey` 或 `fileKey`，一条富文本消息里就能放多张图片或视频：

```bash
key=$(cohub spaces channels run feishu_bot upload_file --file cover.png | jq -r .imageKey)
cohub spaces channels run feishu_bot reply_message --input "$(jq -n --arg key "$key" \
  '{messageId:"om_x",msgType:"post",content:{zh_cn:{content:[[{tag:"text",text:"Cover"}],[{tag:"img",image_key:$key}]]}}}')"
```

`cohub connections actions <connector>` 会逐行列出该连接器的动作和事件；`cohub connections actions <connector> <action>` 会显示某个动作的输入参数。需要传入或返回文件的动作与 `cohub connections run` 一样使用 `--file <path>` 和 `--output <path>`。能调用 `spaces channels run` 的有：在该 Space 中可执行命令（`command.execute`）的成员，以及 Space 自身的 Agent 回合、定时提示与 Hook。App 和由渠道消息创建的 Chat 不能调用。

**只走 Hook、不建 Chat：** 把渠道配置中的 `inbound.chat` 设为 `false` 后，消息不再创建 Chat，也不会自动回复，Space 只会以 `connection.message` 事件收到它们。这一项只能用 CLI 设置，界面中没有对应开关。如果你改过提及规则，请在同一个 `inbound` 对象里一并传入：

```bash
cohub -s <space> spaces channels set feishu_bot --config '{"inbound":{"chat":false}}'
```

## GitHub：仓库事件与动作

在 **资源库 → 连接** 中选择 **GitHub**，选择个人账号或组织，安装应用并授权访问指定仓库。Agent 只能访问你和应用都有权限的仓库。每个安装实例只能连接一个 Cohub 账号。只想在会话里查 Issue、审阅 PR 或查看 CI 时，无需添加渠道。

要自动处理事件，请在 **Space 设置 → 渠道** 中添加 GitHub 连接并选择仓库。它只触发 `connection.event`，不会创建会话。仓库名优先于组织名，其余仓库交给未指定范围的 Space。允许的动作默认全关，勾选后会以连接者的 GitHub 身份执行。不要直接根据外部评论触发合并、工作流或发布。

```bash
cohub connections connect github
cohub connections actions github
cohub connections run github get_pull_request --input '{"repo":"owner/project","number":8}'
cohub -s <space> spaces channels bind github --repo owner/project --action get_pull_request list_pull_request_files
```

## 边界与常见报错

- **仅所有者可做的修改（HTTP 403）：** 只有连接的所有者才能把它添加到 Space、修改应答范围或修改允许的动作（否则返回 `connection not owned by you`），并且还需具备该 Space 的 `channel.manage` 权限。其他拥有 `channel.manage` 的成员可以修改配置（默认模型、提及规则、回复呈现方式）并移除渠道。
- **应答范围冲突（HTTP 409）：** 已被某个 Space 列出的外部会话不能再被另一个 Space 列出（`Another Space's channel already covers <id>`）；同一个连接也只能有一个 Space 应答全部外部会话（`Another Space already answers every chat of this connection`）。为后添加的渠道单独指定应答范围即可。
- **连接已是该 Space 的渠道（HTTP 409）：** 一个连接在同一个 Space 中只能添加一次；需要调整时修改它的应答范围或配置，不要重复添加。
- **一个机器人只能由一个 Cohub 账号使用（HTTP 409）：** 如果另一个 Cohub 账号已经把同一个机器人用作渠道，添加会失败并返回 `Another Cohub account already uses this bot as a channel`。
- **连接需要重新连接（HTTP 409）：** 处于 **需要重新连接** 状态的连接不能添加到 Space，请先在 **资源库 → 连接** 中重新连接。
- **断开仍在使用的连接（HTTP 409 `connection_in_use`）：** 同时把它从这些 Space 中移除（`?unbindChannels=true`、`cohub connections rm --unbind`），或先逐个移除。
- **登录了另一个账号（HTTP 409 `connection_account_mismatch`）：** 重新连接时必须登录这个连接的账号。要使用另一个账号，请把它添加为新连接。
- **动作未被允许（HTTP 403）：** 在所有者允许该动作之前，`spaces channels run` 会返回 `This channel does not allow <action>`。允许一个连接器并不提供的动作会返回 HTTP 400。
- **成员降级或移除会自动移除渠道：** 当连接所有者在 Space 中被降级为更低角色或被移出成员列表时，该 Space 中使用其连接的所有渠道会立即被移除；其他 Space 仍可继续使用这些连接。
- **所有者失去写权限或计费拦截：** 若连接所有者不再拥有该 Space 的 `session.prompt.fullaccess` 权限，入站消息会被忽略；若触发计费拦截，Cohub 会直接向外部会话回复计费提示消息。
- **微信扫码超时与验证码限制：** 二维码 **10 分钟**后过期，需重新开始以获取新的二维码；验证码输错次数过多会终止本次连接，需稍后再重新连接。
- **常见平台配置遗漏：**
  - **Discord：** 未开启 **Message Content Intent** 或缺少服务器权限会导致读不到消息或回复失败；提及规则开启时，服务器频道内未 `@Bot` 的消息会被忽略。未开启 **Server Members Intent** 时收不到 `member.joined` 和 `member.left`。
  - **飞书 / Lark：** 国际版 Lark 错选成飞书（或反之）、未开启 Bot 能力、未使用**长连接**事件订阅或应用未发布，均会导致凭据被拒绝、`auth_failed` 或收不到消息。没有在 **事件与回调** 中添加的事件不会送达。
  - **QQ Bot：** 未开通 QQ 开放平台 WebSocket 网关权限或未开启 C2C / 群聊消息事件会导致无法连上网关或无消息触发。

## 下一步

- [Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks) — 处理 `connection.message` 与 `connection.event` 事件，并在 Hook 中运行允许的动作
- [成员、邀请与权限](/zh/docs/collaborate/members-and-access) — 了解 `host` / `builder` / `guest` 权限边界，包括 `channel.manage` 与成员降级时自动移除渠道的规则
- [CLI](/zh/docs/developers/cli) — `cohub connections` 与 `cohub spaces channels`
- [Spaces](/zh/docs/workspace/spaces) — 管理 Space 设置、环境变量与 Sandbox 配置
- [Chats](/zh/docs/workspace/chats) — 使用系统标签筛选对话、查看轮次记录、分叉与公开分享会话
- [产品地图](/zh/docs/learn/product-map) — 查看外部消息渠道与 Spaces、Apps、画板及本地 Runtime 的整体关系
