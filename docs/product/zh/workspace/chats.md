---
title: Chats
description: 使用 Chats 与 composer 和 Agent 协作 — 模型、turns、forks、skills 与分享。
seoDescription: Space 里的每段对话上下文就是一个 Chat，CLI 与 API 中叫 session。页面讲新建与分叉、右侧栏的产出标签、composer 里的模型、附件、slash 命令和 @space 提及，还有 follow-up 的 steer 与取消，以及 Chat 的访问控制。
---

Chat 是 Space 内的对话上下文。在 CLI / API 中，它是 **session**。

## 创建与打开 Chats

- **New Chat** 在当前 Space 开启新线程
- 侧栏列出最近 Chats，常按 labels 分组
- 跨 Space 的最近 Chats 也会出现在 sessions inbox

目标分叉时开多个 Chats；需要连续性时保持同一 Chat。

## Chat 结构

| 部分 | 作用 |
| --- | --- |
| Transcript | 消息、工具调用、流式输出 |
| Turns | 可导航的工作单元 |
| Composer | 输入、模型、附件、slash 工具 |
| Header / actions | 重命名、分享 / 访问、相关工具 |

## 侧栏

右侧栏把 Chat 的产出放在手边。

| Tab | 内容 |
| --- | --- |
| 本对话 | 这个 Chat 生成的媒体（含实时进度）和改动的文件 |
| 文件 | Space 文件树，本对话改动过的文件带有圆点标记 |
| 媒体 | Space 内全部生成结果，可按类型筛选 |
| 应用 | 已安装的 Apps |

改动的文件来自 Agent 的 write / edit 工具调用。shell 命令写入的文件不会归属到 Chat。CLI 可用 `cohub spaces sessions files <sessionId>` 查看同样的数据。

## Composer

Composer 是你驱动 Agent 的入口。

### 发送消息

- `Enter` 发送
- 需要绕过本地拦截时可用 force send
- 长说明可粘贴，也可作为文件附加

### 选择模型

按任务选择模型。UI 允许时，可在 turns 之间切换。

想用自己的订阅，可在 **设置 → BYOK** 中连接，例如用 ChatGPT 登录以使用 Codex 模型。连接后，它的模型会出现在你设定的名称下，用量计入你的套餐，不消耗 Cohub 额度。你可以按用户名把它共享给其他用户。对方以 `<你的用户名>/<名称>` 选择它的模型，看不到你的登录凭证；你可以看到每个人的用量。

### 附件

当 Agent 需要工作区里还没有的素材时，附加图片或文件。

### Slash commands 与 skills

输入 `/` 浏览 prompt templates 与 skills。

- Prompt templates 插入结构化指令
- Skills 常以 `/skill:name` 出现
- 可用性取决于 Space、用户、平台和已挂载 Mods

Prompt templates 可通过 `{{cohub.session.id}}`、`{{cohub.space.id}}` 和 `{{cohub.user.uuid}}` 引用当前上下文。未知或不可用的变量会保留原文。

### Mentions

当你希望 Agent 拉取另一个你可访问 Space 的上下文时，使用 `@space`。粘贴公开 App URL 可创建 App mention，供 Agent 解析或下载。

输入 `@` 并选择 Space 成员即可提及某人：对方会在收件箱收到通知，如果开启了推送或邮件，也会通过这些渠道收到。只有能打开该对话的人才会被通知。

Mentions 适合有意的上下文引用，不适合每条消息都用。

### 通知

你发起的任务完成或失败时，如果你不在 Cohub 前台，会收到一条推送；结果本身就在对话里。**资源库 › 通知** 保留提及你的消息直到你读过；同一对话的多次更新会合并为一条，打开对话后所有设备上的相关条目都会标为已读。可以在 **设置 › 通知** 中按类型选择收件箱、推送和邮件，比如让完成的任务也留在收件箱。

### 来自其他 Space 的回复

Agent 可以把任务交给另一个 Space 并等待结果：`cohub -s <space> spaces prompt --reply "…"`。那个对话完成后，最终回复会作为来自该 Space 的消息回到这里，Agent 接着处理。回复到达前，发出的消息会显示「等待回复」。

## 与 turns 协作

Chats 是 turn-based：

1. 你发送 prompt
2. Agent 流式响应，常伴随工具调用
3. Turn 结束
4. 你继续、fork，或停止

实用模式：

- 大改前先要计划
- 下一条指令前先检查文件 diff / 预览
- 想探索另一条路径时 fork

### Follow-ups

某些排队中的 follow-ups 可被 steer 或 cancel。当 Agent 正在执行、而下一条指令需要改变时使用。Steer 会等 Agent 执行完当前的工具调用，再把你的消息插到它的下一步之前；需要立刻打断时使用停止。在网页端，停止还会把排队中的引导和 follow-ups 按原顺序放回输入框（在你的草稿之前），你重新发送后才会发出。Agent 已经开始处理的消息会继续执行；附件无法放回输入框的消息会留在队列中。

## Forking

想保留当前历史、又探索不同路径时，fork Chat。

Forks 会保留谱系，方便比较方案，而不会覆盖原线程。

## 分享与访问

Chats 可以有超出 Space 默认策略的访问控制。

常见场景：

- 在共享 Space 内保持某个 Chat 私密
- 给特定线程更宽的只读访问
- 分享对话而不开放整个工作区

具体策略在 Chat / session access 与 Space settings 中。

## Labels 与组织

给 Chats 加 labels，让侧栏保持可扫读：

- 按功能
- 按状态（`todo`、`blocked`、`shipped`）
- 按协作者或 channel 来源

系统 labels 也可能按 user / channel / source 出现。

## 常用快捷键

| 动作 | 快捷键 |
| --- | --- |
| 全局搜索 | `⌘K` / `Ctrl K` |
| 新建 chat | `⌘O` / `Ctrl O` |
| 打开帮助 | `?` |
| 聚焦 composer | `i`（未在别处输入时） |
| 发送 | `Enter` |

完整列表见应用内帮助。

## 实用建议

- 尽量一个 Chat 一个目标
- 把持久项目状态放进文件，而不只写在 Chat 文案里
- 工作区到达好里程碑时 Save Space
- 若 Agent 迷失，重述目标并指向具体文件

## 相关

- [Spaces](/zh/docs/workspace/spaces)
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)
- [Saves](/zh/docs/workspace/saves)
- [上下文网络](/zh/features/context-network) —— 把其他 Space 的上下文带进 Chat
- [AI 研究工作区](/zh/use-cases/ai-research-workspace) —— 资料分 Space 存，用到时拉进来
