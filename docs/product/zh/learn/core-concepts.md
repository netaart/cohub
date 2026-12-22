---
title: 核心概念
description: Cohub 核心对象的准确定义、操作约束与 CLI/API 名称，覆盖 Space、Chat、Save、Sandbox、本地 Runtime、Board、App、Channel、Space Hook、Space 钱包与角色权限。
seoDescription: Cohub 核心对象的定义、约束与 CLI/API 名称：Space、Chat、不可变 Save、Sandbox、本地 Runtime、Board、App、Discord/飞书/Lark/微信/QQ 渠道、Mod、Skill、Task、Space Hook、Space 钱包与角色权限。
---

这页给出 Cohub 全部核心对象的准确定义、运行约束，以及它们在 CLI 与 API 中的对应名称。

## Space

Space 是隔离的工作区边界，容纳 Chats、文件、Saves、Tasks、Boards、Apps 与配置。

- 每个账户都自带个人 Home Space（slug 为 `home`）。未传 `-s <space>`、未设 `COHUB_SPACE_ID` 且当前目录未绑定本地 Runtime 时，`cohub prompt`、`completion`、`decision`、`generate`、`apps` 和 `public` 会默认回退到 `home`。
- Space 可通过 `/:username/:spaceSlug` 或 `/spaces/:id` 访问。

## Chat

Chat 是 Space 内独立的对话上下文，维护自己的消息历史、turns、分支（fork）、模型/Harness 选择以及可选的 Chat 级访问覆盖。

- 同一个 Space 可以并行运行多个 Chat，共用同一份工作区文件。
- 在 CLI 和 API 中对应 **session**（`cohub spaces sessions`）。

## Agent

Agent 是在 Space 内响应对话或自动化触发的执行协作者。它直接读写工作区文件、在云端 Sandbox 或本地 Runtime 中运行命令、调用 Skills，并将执行结果流式输出回 Chat。

## Save

Save 是 Space 工作区的不可变快照。在 CLI 和 API 中对应 **checkpoint**（`cohub spaces checkpoints`）。

- **支持的操作：** 浏览快照文件树与内容、与父级或其他 Save 对比 Diff，以及通过 **新建 Space**（`/spaces/new?checkpointId=<id>`）或 `cohub spaces create --checkpoint <id>` 从该快照分叉出新的独立 Space。
- **约束——不支持原地恢复：** Save 无法将当前 Space 原地回滚或覆写到历史状态；要从旧快照继续，必须分叉出新 Space。
- **并发限制：** 同一 Space 同时只能执行一个存档任务，前一个未完成时重复提交会返回 HTTP `409`。

## Files

Files 即 Space 文件系统——在云端 Sandbox 中默认位于 `/workspace`，在本地 Runtime 中指向绑定的本地项目目录。它是成员与 Agent 共同编辑、Save 快照记录以及发布 App 或公共文件的真实状态源。

## Sandbox

Sandbox 是云端 Space 背后的隔离执行环境，负责运行进程与服务、执行可选的 `.cohub/setup` 启动脚本、注入环境变量与挂载的 Mods，并暴露端口用于预览或发布 App。

## 本地 Runtime（Local Runtime）

本地 Runtime 通过 `cohub runtime up` 把本机目录连接到 Space，让 Agent 通过本地 Harness（`cohub`、`pi`、`codex`、`claude`、`workbuddy`、`cursor` 或 `antigravity`）直接操作本地文件。

- **约束：** 一个 Space 同时只能保持一条本地 Runtime 连接；用户在对话中选择的是 Harness，而不是特定机器。
- 安装、Harness 同步与排错见 [本地 Runtime](/zh/docs/workspace/local-runtime)，云端与本地差异见 [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)。

## Board（画板）

Board 是 `.board` 格式的 JSON 文档，包含三个顶层集合：`board`（画布设置）、`items`（frame、文本、图形、手绘路径、箭头、媒体与卡片）和 `animations`（按属性路径驱动的关键帧轨道）。

- **约束：** 只有 `frame` 类型元素可以作为父容器容纳子元素；元素可挂载脚本实现本地交互，整个 `.board` 文件可直接发布为 Board App。
- 编辑、动画、脚本与导出见 [画板](/zh/docs/create/boards)，发布 Board App 见 [Apps](/zh/docs/create/apps)。

## App

App 是对外可分享的 Web 表面，可由单个 HTML 文件、`.board` 文件、静态目录或运行中的 Sandbox 端口发布。App 支持版本管理、`public` 或 `space` 可见性以及运行时权限范围（scopes），访问路径为：

```text
/:username/:spaceSlug/w/:appSlug
```

## Channel（外部消息渠道）

Channel 将外部消息平台接入 Space，使外部消息映射为 Chat，并将 Agent 回复路由回原平台。

- **实际支持的平台：** **Discord**、**飞书 / Lark**、**微信**、**QQ**。
- **约束：** 不支持 Telegram。机器人先在 **资源库 → 连接** 中接入一次，再在 Space 设置 → **渠道** 中添加到目标 Space；只要各 Space 分别指定应答的外部会话，一个连接可以服务多个 Space。
- **CLI：** `cohub connections` 与 `cohub spaces channels`。
- 接入流程与消息路由详见 [外部消息渠道](/zh/docs/collaborate/channels)。

## Label（标签）

Label 用于在 Space 中组织 Chats、Saves 与文件。

- **系统标签** 由平台自动写入，用于归因来源（`session-source:*`，如 `web`、`desktop`、`mobile`、`cli`、`feishu`、`wechat`、`discord`、`qq`、`scheduled_task`、`space_hook`）和发起者（`session-initiator:*`，即 `human`、`agent` 或 `automation`）。由 Agent 或自动化发起的对话，在有人发言后会改为 `human`，且不再变回。
- **用户标签** 用于自定义分组与侧栏筛选。
- 个人标签与 Space 标签的管理见 [个人资料、标签与推荐](/zh/docs/account/profile-labels-and-referrals)。

## Mod

Mod 将另一个 Space 以只读方式挂载到当前 Space 的 `/mods/<slug>`，用于共享 Skills、提示模板与工具，而无需手工复制文件。

- **约束：** 添加、启用、停用、修改挂载 slug 或移除 Mod 后，需要重启 Sandbox 才会生效。
- 挂载配置与规则叠加见 [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)。

## Skill

Skill 是可在 Chat 输入框调用（例如 `/skill:<name>`）或由 Agent 加载的可复用能力包，来源包括当前 Space、用户配置、平台默认项或已挂载的 Mods。发现规则与提示模板见 [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)。

## Task（任务）

Task 是异步后台执行的运行记录，涵盖存档创建、媒体生成、Space Hook 执行和长耗时任务。在 CLI 与 API 中对应 **task run**（`cohub tasks`）。状态查询与失败排查见 [任务与定时提示](/zh/docs/extend/tasks-and-schedules)。

## Scheduled prompt（定时任务）

Scheduled prompt 负责延迟或周期性发送提示：通过 `--delay-ms` 或 `--at <iso>` 执行一次性调度，或通过 5 字段 `--cron` 与 IANA `--timezone` 执行周期任务。在 CLI 与 API 中对应由 `cohub prompt` 创建的 **cron job**（`cohub cron-jobs`）。调度参数与管理命令见 [任务与定时提示](/zh/docs/extend/tasks-and-schedules)。

## Space Hook

Space Hook 是声明式异步自动化规则，配置文件放在 `.cohub/hooks/*.yml`、`.cohub/hooks/*.yaml` 或 `.cohub/hooks/*.json`（`schema: cohub.space-hook.v1`）。

- **约束：** 每个文件定义一个 Hook（文件路径即其标识），监听指定 Space 事件（如 `space.fs.changed`、`checkpoint.created`、`session.turn.finalized`），且必须在 `run`、`prompt`、`uses` 三种动作中严格指定其一。
- Schema、事件清单、动作语义与入站 Webhook 见 [Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks)。

## Space 钱包（Space Wallet）

Space 钱包是按 Space 独立结算的用量余额，与 Space 商务（Commerce）相互独立。拥有 `space.view` 权限的登录用户可为其充值；当 Host 开启公开资助后，任意登录用户均可通过 `/spaces/:id/fund` 资助。

- **约束：** 结算采用整笔扣费（余额足够则全额由 Space 钱包支付，否则全额由触发用户支付，不支持拆分支付）；不支持提现；向 Space 钱包充值不会授予额外的 Space 访问权限。
- 充值、结算规则与 Space 商业化见 [计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet)。

## 权限与角色

Space 成员分为三个角色，权限边界严格区分：

| 角色 | 允许的操作 | 不允许的操作 |
| --- | --- | --- |
| **host** | 完整管理权限：编辑 Space 资料与设置、管理成员与访问策略、管理渠道/Mods/Sandbox/标签/商务，并包含全部 `builder` 权限 | — |
| **builder** | 查看与编辑 Chat、发送完整权限提示、管理 Chat 级访问、编辑文件、创建 Save、执行命令、媒体生成、管理 App 与定时任务、分配标签、查看成员/渠道/Mods/Sandbox/Tasks | 不能修改 Space 资料、不能管理成员/邀请/访问策略、不能创建或删除 Space 标签，也不能管理渠道、Mods、Sandbox 或商务 |
| **guest** | 只读权限：查看 Space、标签、Chats、Saves 与过滤后的文件（`file.view.filtered`） | 不能发送提示、编辑文件、创建 Save、执行命令、管理 App/定时任务，也不能查看 Tasks |

在 Space 设置 → **访问权限** 中，还可分别配置已登录用户的默认角色（无权限、`guest` 或 `builder`）以及匿名访客的默认角色（仅无权限或 `guest`）。App 访问运行时 API 时需声明自身权限范围，并在运行时请求访问者授权。完整角色矩阵、邀请链接与单对话访问覆盖见 [成员、邀请与权限](/zh/docs/collaborate/members-and-access)。

## 边界与常见误区

- **Save 不是原地回滚：** Save 只能用来查看文件、对比 Diff 和分叉新 Space，无法直接把当前 Space 退回到旧版本。
- **外部渠道仅支持 4 个平台：** 仅支持 Discord、飞书/Lark、微信和 QQ，不支持 Telegram。渠道不再是单独的账号：机器人是 **资源库 → 连接** 中的一个连接，只有它的所有者才能把它添加到 Space。
- **角色权限边界：** 匿名访客最高只能设为 `guest`，不能设为 `builder`；`builder` 无法修改仅限 `host` 的 Space 设置（资料、成员与访问策略、Mods、渠道、Sandbox、商务）。
- **Space 钱包不支持拆分扣费：** 单笔费用要么全额走 Space 钱包，要么全额走个人账户，不会混合分摊。

## 下一步

- [快速开始](/zh/docs/learn/quick-start) —— 走通 Space → Chat → Save → App 完整流程
- [产品地图](/zh/docs/learn/product-map) —— 查看每个对象在 Web 界面的具体位置
- [Spaces](/zh/docs/workspace/spaces) —— 管理与配置 Space
- [Saves](/zh/docs/workspace/saves) —— 浏览、对比与分叉快照
- [Apps](/zh/docs/create/apps) —— 发布 HTML、Board、目录与端口 App
- [CLI](/zh/docs/developers/cli) —— 在终端中操作上述对象
