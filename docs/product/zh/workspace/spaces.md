---
title: Spaces
description: 在 Cohub 中创建与管理 Space，配置五个 Space 设置分区，使用 Home Space 存放用户级规则与模型配置，以及查看活动与用量。
seoDescription: 在 Cohub 中创建和管理 Space：配置 Slug、头像、置顶与个人归档，使用 Home Space 发布用户规则与 models.json，管理资料/访问权限/环境/渠道/Sandbox 五大设置分区、钱包与商务入口，并查看活动与用量统计。
---

本页说明如何创建、配置、置顶和归档 Space，解释 Home Space（slug 为 `home`）存放并发布哪些用户级文件，列出 Space 设置的全部真实分区与入口，并给出对应的 `cohub spaces` 命令。

## 一个 Space 包含什么

Space 是 Cohub 中承载项目的容器，包含以下部分：

- **Chats**：用于交互式与定时 Agent 协作的对话线程
- **文件与 Board**：位于 `/workspace`（云端 Sandbox 或已连接的本地 Runtime）
- **Saves**：不可变的工作区快照，用于查看、对比 Diff 和分叉新 Space
- **Apps**：从工作区单个 HTML 文件、静态目录或运行中端口发布的应用
- **设置**：访问权限、环境变量、Mods、外部渠道、Sandbox 算力、Space 钱包与商务配置

## Space 生命周期

### 创建 Space

- **Web 端：** 进入 **资源库 → Spaces**（`/spaces`）点击 **New Space**（`/spaces/new`），或在任意 Save 详情页点击 **New space**（`/spaces/new?checkpointId=<id>`）从快照分叉。
- **CLI：** `-n, --name` 为必填项，可按需指定快照、Sandbox 镜像、算力规格和休眠策略：

```bash
cohub spaces create -n "docs-site" -d "Product docs workspace"
cohub spaces create -n "docs-fork" --checkpoint <checkpointId>
cohub spaces create -n "game-proto" --image game --spec boost --auto-destroy idle --idle-ttl 3600
```

其中 `--image` 支持 `default` 或 `game`；`--spec` 支持 `standard`、`boost` 或 `ultra`；`--auto-destroy` 支持 `idle` 或 `never`；`--idle-ttl` 单位为秒，上限 `2592000`（30 天）。

### 名称、Slug、头像与点赞贴纸

在 **Space 设置 → 资料**（`/spaces/:id/settings#profile`）或 CLI 中管理 Space 的公开身份：

- **Slug（别名）：** 1–80 位小写 ASCII 字母、数字、连字符或下划线，首尾不能为分隔符，保留词不可用。配合账户用户名组成公开地址 `/:username/:spaceSlug`。修改 Slug 后，旧地址会自动跳转到当前 Space，直到有其他 Space 占用该旧 Slug。
- **头像与简介：** 在 **资料** 分区上传 Space 头像并编辑简介。
- **点赞贴纸（Like sticker）：** 替换该 Space 已发布 App 上的默认爱心图标，支持 1 MB 以内的 PNG、GIF 或 WebP 图片。

```bash
cohub spaces update <space> --name "Docs Site" --slug docs-site
cohub spaces rename <space> "Docs Site"
cohub -s <space> spaces avatar ./avatar.png
cohub -s <space> spaces like-sticker ./sticker.webp
cohub -s <space> spaces like-sticker --clear
```

### 置顶与归档

置顶和归档都只影响**你个人的视图**（底层分别对应个人标签 `user:pinned` 与 `user:archived`，详见 [个人资料、标签与推荐](/zh/docs/account/profile-labels-and-referrals)）：

- **置顶（Pin）：** 让 Space 出现在置顶筛选列表中（`cohub spaces ls --pinned`）。
- **归档（Archive）：** 将 Space 从你的默认列表和选择器中隐藏，同时移除 `Pinned` 标签。随时可在 **已归档** 视图点击 **取消归档**（Unarchive）或通过 CLI 恢复。

```bash
cohub spaces pin <space>
cohub spaces unpin <space>
cohub spaces archive <space1> <space2>
cohub spaces ls --archived
cohub spaces unarchive <space1>
```

## Home Space（`home`）

Home Space 是每个用户的个人配置 Space，固定使用 slug `home`。可从 **设置 → 用户规则 → 打开 Home Space**（`/settings/rules`）进入，或在 CLI 中使用 `-s home` 指定。

### Home Space 存放的用户级文件

在 Home Space 中创建 **Save** 后，Cohub 会发布其工作区中的四个白名单路径（发布路径内不允许使用符号链接）：

| Home Space 内路径 | 用途 | 生效方式 |
| --- | --- | --- |
| `AGENTS.md` | **用户规则（User Rules）**——只读挂载于 `/configs/user/AGENTS.md`，并自动注入每个新 Chat 的上下文 | 在 Home Space 创建 **Save** 后发布（可在 **设置 → 用户规则** 预览） |
| `CLAUDE.md` | 额外的用户级 Agent 指令文件 | 在 Home Space 创建 **Save** 后发布 |
| `.agents/` | 用户级 skills 与 prompt templates | 在 Home Space 创建 **Save** 后发布 |
| `.cohub/` | 用户级配置，包括 `.cohub/models.json`（自定义模型 Provider 及 `contextWindow` 等参数覆盖）与 `.cohub/speech.json`（用户朗读音色） | 在 Home Space 创建 **Save** 后发布 |

此外，Home Space 中的 `.cohub/agent.json` 会直接从工作区读取，用于控制排队 follow-up 的投递方式（`together` 或 `one_by_one`；须为工作区内的普通文件且不超过 4,096 字节）。

不要在 `AGENTS.md`（用户规则）中写入 token、密码、私钥或敏感个人数据：已发布的规则会作为系统上下文发送给模型。

### CLI 默认回退目标

当 `-s <space>`、`COHUB_SPACE_ID` 与本地目录 Runtime 绑定均未设置时，`cohub prompt`、`cohub completion`、`cohub decision`、`cohub generate`、`cohub apps` 和 `cohub public` 会默认回退到你的 `home` Space。其他按 Space 执行的命令（如 `spaces files`、`spaces checkpoints`、`run`）则会报错并要求明确指定目标。

## Space 设置

从 Space 左侧栏点击 **设置** 进入 `/spaces/:id/settings`。

- **顶栏入口按钮：** **Space 钱包**（`/spaces/:id/wallet`）与 **商务**（`/spaces/:id/settings/commerce`），详见 [计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet)。
- **五个设置分区**（桌面端为左侧导航，移动端为顶部筛选条）：

| 分区 | 锚点 | 配置项 |
| --- | --- | --- |
| **资料**（Profile） | `#profile` | 头像、Space 名称、Slug（`/:username/:spaceSlug`）、简介、Space ID 与 **点赞贴纸** |
| **访问权限**（Access） | `#access` | 已登录用户与匿名访客的默认角色、自定义访客 App（`--guest-app`）、成员与角色（`host`、`builder`、`guest`）、邀请链接以及 App 访问授权，详见 [成员、邀请与权限](/zh/docs/collaborate/members-and-access) |
| **环境**（Environment） | `#environment` | Sandbox 环境变量（可设为**密钥**或**普通变量**，密钥会在 Agent 所运行命令的输出中隐藏）与挂载的 Space（Mods，挂载于 `/mods/<slug>`），详见 [Mods、Skills 与提示模板](/zh/docs/extend/mods-skills-and-prompts) |
| **渠道**（Channels） | `#channels` | 把 **资源库 → 连接** 中接入的机器人（Discord、飞书/Lark、微信、QQ）添加为渠道、指定各渠道应答的外部会话、配置渠道默认模型，以及 Discord 频道 / 飞书群聊的 @提及 开关，详见 [外部消息渠道](/zh/docs/collaborate/channels) |
| **Sandbox** | `#sandbox` | Sandbox 运行状态、算力规格、休眠与自动销毁策略、工作区存储用量、镜像与启动脚本状态，详见 [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) |

## 活动与用量

- **Web 端：** 从 Space 左侧栏打开 **活动**（`/spaces/:id/activity`）查看汇总指标、每日热力图、贡献者列表与排行。仅当你的角色具备费用查看权限时，页面才显示费用列。
- **CLI：**

```bash
cohub -s <space> spaces activity
cohub -s <space> spaces activity 7 --json
cohub -s <space> spaces usage
cohub -s <space> spaces usage 90 --json
```

`spaces activity [days]` 默认统计近 `30` 天（上限 `365` 天），输出用量、贡献者与排行；`spaces usage [days]` 默认统计近 `30` 天（下限 `1` 天），输出 token、请求数、成功数、错误数与费用汇总。

## 常用 CLI 命令（`cohub spaces`）

以下是已验证的 Space 管理子命令与参数：

```bash
cohub spaces ls [--mine] [--pinned] [--archived] [--json]
cohub spaces get [space] [--json]
cohub spaces create -n <name> [-d <desc>] [--checkpoint <id>] [--image <default|game>] [--spec <standard|boost|ultra>] [--auto-destroy <idle|never>] [--idle-ttl <seconds>] [--json]
cohub spaces update <space> [--name <name>] [--slug <slug>] [--json]
cohub spaces rename <space> <name>
cohub -s <space> spaces avatar <path> [--json]
cohub -s <space> spaces like-sticker [path] [--clear] [--json]
cohub spaces config <space> [--auto-destroy <idle|never>] [--idle-ttl <seconds>] [--spec <standard|boost|ultra|auto>] [--image <default|game|auto>] [--guest-app <id|slug|none>] [--json]
cohub -s <space> spaces setup [space] [--json]
cohub spaces pin <space>
cohub spaces unpin <space>
cohub spaces archive <spaces...> [--json]
cohub spaces unarchive <spaces...> [--json]
cohub -s <space> spaces activity [days] [--json]
cohub -s <space> spaces usage [days] [--json]
```

`cohub spaces` 下还挂载了 `files`、`checkpoints`、`sessions`、`turns`、`members`、`access`、`app-access`、`invites`、`mods`、`labels`、`webhooks`、`displays`、`wallet` 与 `commerce` 子命令组。

## 边界与常见错误

- **Space 不是什么：** Space 不是 **Save**（Save 是工作区文件与 Board 的不可变快照），不是 **Board**（Board 是存放在 Space 内的 `.board` 画板文件），也不是 **公开 App**（App 是从 Space 文件、目录或端口发布出来的独立访问入口，有自己的 App slug 与可见性）。
- **归档后的 Space 仍可访问且数据不变：** 归档 Space 只是为你个人打上 `user:archived` 标签（并取消 `Pinned`），不会删除文件、Chat、Save 或已发布 App，也不会影响其他成员的列表。归档后依然可以通过直链或 Space ID 打开、用 `cohub -s <space>` 操作、通过 `cohub spaces ls --archived` 列出，或用 `cohub spaces unarchive <space>` 恢复。永久删除 Space 的方式当前未公开说明。
- **Home Space 重名冲突：** 如果账号下已有叫 `Home` 但 slug 不是 `home` 的 Space，从 **设置 → 用户规则** 打开 Home Space 会报错，需要先在该 Space 的 **Space 设置 → 资料** 中将 slug 设为 `home`。
- **Home Space 改动须 Save 才发布：** 修改 Home Space 中的 `AGENTS.md`、`CLAUDE.md`、`.agents/`、`.cohub/models.json` 或 `.cohub/speech.json` 后，必须创建一次 Save 才会对外发布；发布路径内的符号链接会被拒绝。
- **修改 Mod 与 Sandbox 配置需重启生效：** 在 **环境** 中添加、启停、修改 mount slug 或移除 Mod 会触发 Sandbox 重启；在运行中的 Sandbox 上切换算力规格或镜像会标记为待重启，重启后生效。

## 下一步

- [Chats](/zh/docs/workspace/chats) —— 发送提示、管理队列与快捷键
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 工作区文件、端口预览与云端 Sandbox
- [Saves](/zh/docs/workspace/saves) —— 创建不可变快照、查看 Diff 与分叉 Space
- [Apps](/zh/docs/create/apps) —— 从 Space 发布文件、目录或端口
- [BYOK](/zh/docs/account/byok) —— 在 Home Space `.cohub/models.json` 中配置自带模型
- [CLI](/zh/docs/developers/cli) —— 完整命令参考与目标 Space 解析规则
