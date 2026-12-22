---
title: 产品地图
description: 快速定位 Cohub Web 界面的顶层分区、资源库 5 个视图、对话右侧 5 个标签页、Space 设置 5 分区与账户设置 7 个分组。
seoDescription: Cohub Web 界面完整导航地图：桌面端与移动端顶层分区、资源库 5 个视图（Space/App/定时任务/通知/连接）、对话右侧 5 个标签页、Space 设置 5 分区与钱包/商务入口、账户设置 7 个分组，以及与产品文档分区的对应关系。
---

这页用于快速定位 Cohub Web 端各个导航区域、侧栏标签页和设置分组，并说明当前产品文档各分区分别对应哪些页面。

## 顶层导航（桌面端与移动端）

Cohub 按屏幕尺寸划分顶层导航入口：

| 分区 | 路由 | 桌面端位置 | 移动端位置 |
| --- | --- | --- | --- |
| **对话**（Chats） | `/sessions` | 左侧栏顶部图标 | 底部标签栏 |
| **资源库**（内部区域 `spaces`） | `/spaces` | 左侧栏顶部图标 | 底部标签栏 |
| **账户**（Account） | `/settings/general` | 左侧栏底部入口 | 底部标签栏 |

- **全局搜索与帮助：** 按 `⌘K` / `Ctrl K` 打开全局搜索与导航，按 `?` 打开快捷键面板。
- **移动端底栏自动隐藏：** 进入 `/spaces/new`、具体对话页（`/spaces/:id/sessions/:sessionId`）或 Space 子页面（`files`、`checkpoints`、`cronjobs`、`apps`、`tasks`）时，底部标签栏会自动收起。

## 资源库（6 个视图）

进入 **资源库**（`/spaces`）后，可在六个跨 Space 视图之间切换：

| 视图 | 路由 | 内容 |
| --- | --- | --- |
| **Space** | `/spaces` | 你拥有或加入的全部 Space，以及新建入口（`/spaces/new`） |
| **App** | `/spaces/apps` | 跨 Space 的已发布 App，支持按 **我发布的**、**全部可管理**、**已停用** 筛选 |
| **定时任务** | `/spaces/scheduled` | 跨 Space 的定时 prompt / cron job 列表 |
| **通知**（Inbox） | `/spaces/inbox` | 账户通知与跨 Space 动态（`/inbox` 同样指向此处） |
| **连接**（Connections） | `/spaces/connections` | 你接入的第三方账号与机器人（Discord、飞书/Lark、QQ、微信）；接入的机器人可以添加为 Space 的渠道 |
| **机器**（Machines） | `/machines` | 你配对的电脑与他人共享给你的电脑：把文件夹作为 Space 提供、运行命令、传输文件、预览端口 |

## 进入单个 Space 后

桌面端分为左栏、主区与右栏三部分；移动端以抽屉和堆叠页面呈现。

### 左侧栏

- **Space 切换器：** 位于顶部，用于切换或检索 Space。
- **快捷操作：** **新建对话**（`⌘O` / `Ctrl O`）、**设置**（`/spaces/:id/settings`）、**活动**（`/spaces/:id/activity`）和 **新建存档**（`/spaces/:id/checkpoints/new`）。
- **折叠列表：** **对话**（可按系统标签与用户标签分组筛选）、**Saves**（不可变快照列表）与 **Tasks**（后台任务运行记录，默认折叠）。

### 主面板

主面板承载当前 **Chat**——包括对话记录、Turn 操作与输入框（模型/Harness 选择、附件、`/` 提示模板、`/skill:` 技能、`@space` 引用）——或打开的 Space 子页面（存档详情、任务详情、活动、Space 设置、Space 钱包）。

### 对话右侧面板（5 个标签页）

在对话视图旁边，右侧面板最多提供五个标签页：

| 标签页 | 内部标识 | 内容 | 显示条件 |
| --- | --- | --- | --- |
| **本对话**（This chat） | `session` | 当前对话产生的媒体与修改过的文件，支持跳转到对应 Turn | 始终显示 |
| **文件**（Files） | `files` | 工作区文件树、上传、新建文件/Board/目录、HTML 预览与运行中的 Sandbox 端口 | 始终显示 |
| **媒体**（Media） | `media` | 整个 Space 的媒体生成流 | 需具备 `taskrun.view` 权限 |
| **应用**（Apps） | `apps` | 当前 Space 的已发布 App、已安装 App 与市场入口 | 始终显示 |
| **定时**（Scheduled） | `scheduled` | 当前 Space 的定时 prompt / cron job | 定时任务可用（`cronjob.view`）时显示 |

## Space 设置（5 个分区 + 钱包与商务入口）

从 Space 左侧栏点击 **设置** 进入 `/spaces/:id/settings`。

- **顶栏操作按钮：** **Space 钱包**（`/spaces/:id/wallet`）与 **商务**（`/spaces/:id/settings/commerce`）。
- **五个设置分区**（桌面端左侧锚点导航，移动端顶部筛选条）：

| 分区 | 锚点 | 配置内容 |
| --- | --- | --- |
| **资料**（Profile） | `#profile` | Space 公开身份：头像、名称、Slug（`/:username/:spaceSlug`）与点赞贴纸 |
| **访问权限**（Access） | `#access` | 已登录用户与匿名访客的默认访问策略、自定义访客页、成员角色（`host`/`builder`/`guest`）与邀请链接 |
| **环境**（Environment） | `#environment` | Sandbox 环境变量与挂载的 Space（Mods，只读挂载于 `/mods/<slug>`） |
| **渠道**（Channels） | `#channels` | 把 **资源库 → 连接** 中接入的机器人（Discord、飞书/Lark、微信、QQ）添加为渠道，指定各渠道应答的外部会话，并配置渠道默认模型 |
| **Sandbox** | `#sandbox` | 运行状态、算力规格、休眠策略、存储用量、镜像与启动配置 |

## 账户设置（7 个分组）

从桌面端左侧栏底部或移动端底栏 **账户** 进入 `/settings/general`：

| 分组 | 路由 | 用途 |
| --- | --- | --- |
| **常规设置**（General） | `/settings/general` | 个人资料与通用偏好 |
| **账单**（Billing） | `/settings/billing` | 个人余额、套餐与账单记录（实例未开启计费时隐藏） |
| **活动**（Activity） | `/settings/activity` | 账户级用量与操作活动 |
| **邀请奖励**（Referrals） | `/settings/referrals` | 推荐链接与奖励 |
| **用户规则**（User Rules） | `/settings/rules` | 跨 Space 生效的个人指令与规则 |
| **BYOK**（自带模型） | `/settings/byok` | 自带模型 API Key 与共享凭据 |
| **通知**（Notifications） | `/settings/notifications` | 通知推送偏好 |

## 全局与公开页面

单个 Space 之外还包含以下入口：

- **全部对话：** `/sessions`
- **公开动态（Trending）：** `/trending`
- **公开 App 页面：** `/:username/:spaceSlug/w/:appSlug`
- **公开 Space 资助页：** `/spaces/:id/fund`（由 Space Host 开启公开资助后可访问）

## 文档导航分区对照

产品文档按以下七个分区组织全部 28 个页面，与界面结构保持对应：

1. **入门** —— [概览](/zh/docs)、[快速开始](/zh/docs/learn/quick-start)、[核心概念](/zh/docs/learn/core-concepts)、[产品地图](/zh/docs/learn/product-map)
2. **工作区** —— [Spaces](/zh/docs/workspace/spaces)、[Chats](/zh/docs/workspace/chats)、[Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)、[Saves](/zh/docs/workspace/saves)、[本地 Runtime](/zh/docs/workspace/local-runtime)、[屏幕与显示](/zh/docs/workspace/displays)
3. **创作与分享** —— [Apps](/zh/docs/create/apps)、[画板](/zh/docs/create/boards)、[模型与多模态生成](/zh/docs/create/media-and-models)、[公共文件](/zh/docs/create/public-files)
4. **协作** —— [成员、邀请与权限](/zh/docs/collaborate/members-and-access)、[外部消息渠道](/zh/docs/collaborate/channels)、[实时房间与音视频](/zh/docs/collaborate/rooms)
5. **扩展** —— [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)、[任务与定时提示](/zh/docs/extend/tasks-and-schedules)、[Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks)
6. **账户** —— [BYOK](/zh/docs/account/byok)、[计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet)、[收件箱与通知](/zh/docs/account/inbox-and-notifications)、[个人资料、标签与推荐](/zh/docs/account/profile-labels-and-referrals)
7. **开发者** —— [App 开发](/zh/docs/developers/apps)、[CLI](/zh/docs/developers/cli)、[SDK](/zh/docs/developers/sdk)、[自部署](/zh/docs/developers/self-hosting)

## 边界与常见界面问题

- **部分标签页与分组按条件显示：** 右侧栏 **媒体** 依赖 `taskrun.view`，**定时** 依赖 `cronjob.view`；账户设置的 **账单** 仅在实例开启计费时显示；Space 左栏的 **Tasks** 默认折叠。
- **修改 Mod 需重启 Sandbox：** 在 Space 设置 → **环境** 中添加、启停、改 slug 或删除 Mod 后，重启 Sandbox 才会生效。
- **侧栏看不到旧对话或存档：** 先检查是否启用了标签筛选或折叠了分组，再判断是否被归档或删除。
- **公共文件（`cohub public`）Web 管理入口：** 公共 CDN 静态文件是否提供独立 Web 管理页面当前未公开说明，目前请通过 CLI 管理，详见 [公共文件](/zh/docs/create/public-files)。

## 下一步

- [快速开始](/zh/docs/learn/quick-start) —— 走通第一个 Space、Chat、Save 与 App
- [核心概念](/zh/docs/learn/core-concepts) —— 查看对象定义与角色权限边界
- [Spaces](/zh/docs/workspace/spaces) —— 管理 Space 与设置
- [Chats](/zh/docs/workspace/chats) —— 对话输入、队列控制与快捷键
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 文件、预览与 Sandbox 运行时
