---
title: 概览
description: Cohub 产品文档入口：核心工作流、Web 界面与 CLI/API 术语对照，以及七大文档分区导航。
seoDescription: Cohub 产品文档总入口，涵盖入门、工作区、创作与分享、协作、扩展、账户与开发者七大分区，对照 Web 界面与 CLI/API 术语，帮助你快速进入 Space、Chat、Sandbox、Save、Board、App、Channel 与 Space Hook 文档。
---

这套文档说明如何在 Web 端、`cohub` CLI 和 TypeScript SDK 中使用 Cohub：从创建 Space、与 Agent 协作，到创建快照存档、发布 App 以及配置自动化。

## 核心工作流

Cohub 以 Space 为边界组织成员、Agent、文件与执行环境，常见操作按以下顺序展开：

1. 创建 Space（[云端 Sandbox](/zh/guides/ai-agent-sandbox) 或本地 Runtime）
2. 打开 Chat 向 Agent 发送提示
3. 查看或编辑文件、Board 与预览端口
4. 创建 Save（不可变快照，用于查看、Diff 或分叉新 Space）
5. [将单文件、.board、目录或端口发布为 App](/zh/use-cases/publish-app-from-ai-sandbox)

Web 界面、`cohub` CLI 与 `@neta-art/cohub` SDK 操作的是同一套 Space 状态与能力。

## 文档分区

产品文档按七个分区组织，覆盖完整功能面：

| 分区 | 涵盖内容 | 页面 |
| --- | --- | --- |
| **入门** | 端到端上手流程、核心对象定义与约束、Web 界面布局 | [快速开始](/zh/docs/learn/quick-start)、[核心概念](/zh/docs/learn/core-concepts)、[产品地图](/zh/docs/learn/product-map) |
| **工作区** | Spaces、Chats、Files、云端 Sandbox、不可变 Saves、本地 Runtime、机器与屏幕显示 | [Spaces](/zh/docs/workspace/spaces)、[Chats](/zh/docs/workspace/chats)、[Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)、[Saves](/zh/docs/workspace/saves)、[本地 Runtime](/zh/docs/workspace/local-runtime)、[机器](/zh/docs/workspace/machines)、[屏幕与显示](/zh/docs/workspace/displays) |
| **创作与分享** | 发布 Apps、编辑 `.board` 画板、模型与多模态生成、公共文件直链 | [Apps](/zh/docs/create/apps)、[画板](/zh/docs/create/boards)、[模型与多模态生成](/zh/docs/create/media-and-models)、[公共文件](/zh/docs/create/public-files) |
| **协作** | Space 角色（`host`/`builder`/`guest`）、邀请与访问策略、外部消息渠道（Discord、飞书/Lark、微信、QQ）与实时房间 | [成员、邀请与权限](/zh/docs/collaborate/members-and-access)、[外部消息渠道](/zh/docs/collaborate/channels)、[实时房间与音视频](/zh/docs/collaborate/rooms) |
| **扩展** | 挂载 Mods、Skills、提示模板、用户规则、Tasks、定时调度与 `.cohub/hooks` [Space Hooks](/zh/features/space-hooks) | [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts)、[任务与定时提示](/zh/docs/extend/tasks-and-schedules)、[Space Hooks 与 Webhooks](/zh/docs/extend/hooks-and-webhooks) |
| **账户** | BYOK 模型密钥、个人计费、Space 钱包、商务、收件箱通知与个人设置 | [BYOK](/zh/docs/account/byok)、[计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet)、[收件箱与通知](/zh/docs/account/inbox-and-notifications)、[个人资料、标签与推荐](/zh/docs/account/profile-labels-and-referrals) |
| **开发者** | `cohub` CLI 参考、`@neta-art/cohub` SDK、App 运行时桥接与权限范围、自部署 | [App 开发](/zh/docs/developers/apps)、[CLI](/zh/docs/developers/cli)、[SDK](/zh/docs/developers/sdk)、[自部署](/zh/docs/developers/self-hosting) |

## 术语对照

产品文档以 Web 界面术语为主，并在需要时映射到 CLI 与 API 名称：

| Web 界面 | CLI / API | 常用 CLI 主命令 |
| --- | --- | --- |
| Chat（对话） | Session | `cohub prompt`、`cohub spaces sessions` |
| Save（存档） | Checkpoint | `cohub spaces checkpoints` |
| Task（任务） | Task run | `cohub tasks` |
| Scheduled prompt（定时任务） | Cron job / 定时 prompt | `cohub prompt --at / --delay-ms / --cron`、`cohub cron-jobs` |

开发者参考页可直接使用 API 名称，并回映到上述界面术语。

## 边界与常见报错

- **Save 不支持原地回滚当前 Space：** Save 是不可变快照，用于浏览文件、查看 Diff 或通过 `cohub spaces create --checkpoint <id>` 分叉新 Space，无法直接原地恢复当前 Space。
- **CLI 省略目标 Space 时的默认回退：** 未传 `-s <space>`、未设 `COHUB_SPACE_ID` 且当前目录未绑定本地 Runtime 时，`prompt`、`completion`、`decision`、`generate`、`apps` 和 `public` 会默认回退到 `home` Space；而 `spaces files`、`spaces checkpoints` 和 `run` 会报缺少目标错误。脚本中建议始终显式传 `-s <space>`。
- **发送与定时调度统一使用顶层 `cohub prompt`：** 直接通过 `--at`、`--delay-ms` 或 `--cron` 配合 `--timezone` 调度。

## 下一步

- [快速开始](/zh/docs/learn/quick-start) —— 创建 Space、发起对话、生成 Save 并发布 App
- [核心概念](/zh/docs/learn/core-concepts) —— 核对全部核心对象的定义、边界与角色权限
- [产品地图](/zh/docs/learn/product-map) —— 快速定位 Web 界面的分区、侧栏标签页与设置项
- [CLI](/zh/docs/developers/cli) —— 终端操作与脚本自动化
- [SDK](/zh/docs/developers/sdk) —— 在 TypeScript 中调用 Cohub API
- [功能](/zh/features) —— 看每个功能做什么
