---
title: 个人资料、标签与推荐
description: 管理 Cohub 个人资料、用户名、设备偏好、个人与 Space 标签、搜索、邀请奖励、账户活动与反馈提交。
seoDescription: 在 Cohub 配置个人资料、用户名改名规则、头像与设备主题，使用个人标签与 Space 标签整理对话、存档和文件，通过命令面板或 CLI 检索内容，管理邀请奖励链接与状态，查看账户活动、Trending 榜单与更新日志并附带诊断日志提交反馈。
---

这页覆盖跨 Space 跟随账户使用的基础能力：修改个人资料与设备偏好、用标签整理对话/存档/文件、通过命令面板或 CLI 搜索、使用邀请奖励链接、查看账户活动与公开榜单，以及附带调试日志提交反馈。

## 个人资料与常规设置

在 **设置 → 常规设置**（`/settings/general`）里管理身份信息与当前设备的偏好。

### 个人资料

- **显示名称**：在 Space 与公开页面中展示，最长 120 个字符，不能为空。
- **用户名（`@handle`）**：1–39 个小写字母、数字或连字符（`a-z`、`0-9`、`-`），不能以连字符开头或结尾，也不能连续出现连字符。用户名会作为公开地址的所有者前缀：公开 Space 地址为 `/<username>/<spaceSlug>`，已发布 App 地址为 `/<username>/<spaceSlug>/w/<appSlug>`。
- **改名规则**：首次设置用户名没有冷却限制；之后每 **12 小时** 最多修改一次。改名后旧地址会跳转到新地址；如果旧用户名日后被他人注册，该地址归新主人所有。
- **头像**：支持 JPEG、PNG、GIF 或 WebP。通过 CLI 上传时会自动居中裁剪并缩放为 1024×1024。
- **邮箱与 ID**：只读展示；点 **ID** 旁的复制按钮可复制完整用户 UUID。

也可以在 CLI 查看公开资料或更新自己的资料：

```bash
cohub profile get alice
cohub profile update --display-name "Alice Chen" --username alice-chen
cohub profile avatar ./avatar.png
```

### 语言、主题与设备偏好

**设置 → 常规设置** 中个人资料以下的选项仅保存在当前设备：

- **语言**：**跟随系统**（浏览器语言）、**English** 或 **简体中文**。
- **主题**：**跟随系统**、**深色**、**浅色**、**Solarized Dark**、**Solarized Light** 等内置主题，保存在本地 `cohub-theme` 偏好中。
- **自定义主题**：在 Home Space 中创建 `.cohub/theme.css`，即可叠加在所选主题之上；可在 **设置 → 常规设置** 随时开关当前设备的自定义主题。
- **默认显示弹幕**：控制遵循默认设置的 Space 是否显示其他对话发来的悬浮消息。
- **设备设置**（桌面端或移动端壳应用）：管理宿主机权限（文件、麦克风、相机、通知、后台运行）以及防休眠等宿主能力。

## 标签

Cohub 的标签分两层：**个人标签**（挂在账户下）与 **Space 标签**（在 Space 内共享）。

### 个人标签

个人标签归属你的账户，包含系统内置标签（`Pinned`、`Archived`、`Liked`）。自建个人标签可以通过 CLI 列出、创建、重命名、排序和删除：

```bash
cohub labels ls
cohub labels create triage
cohub labels rename triage backlog
cohub labels reorder backlog review
cohub labels rm backlog
```

删除个人标签会同时移除它的关联记录。系统标签不能删除；存在子标签时，必须先删除子标签才能删父标签。

### Space 标签

Space 标签保存在具体 Space 内（对应侧边栏的 **标签**），支持用 `/` 组织多级路径（例如 `bug/ui`）。每段标签名最长 80 个字符；顶层名称 `source`、`user`、`channel`、`archived` 为系统保留根标签。

在 Space 内可以为三类资源打标签：

| 资源类型（`<resourceType>`） | 标记对象 |
| --- | --- |
| `session` | Space 中的对话（Chat） |
| `checkpoint` | Space 中的存档（Save） |
| `file` | 工作区内的文件路径 |

单次操作最多同时附加 20 个标签引用。用 `cohub -s <space> spaces labels` 管理 Space 标签：

```bash
cohub -s <space> spaces labels ls
cohub -s <space> spaces labels create bug/ui
cohub -s <space> spaces labels update bug/ui --parent null --rank 1
cohub -s <space> spaces labels attach bug/ui session <chat-id>
cohub -s <space> spaces labels patch session <chat-id> --add bug/ui --remove triage
cohub -s <space> spaces labels set file README.md --labels docs,public
cohub -s <space> spaces labels items bug/ui
cohub -s <space> spaces labels detach bug/ui session <chat-id>
```

## 搜索与命令面板

在网页端按 `⌘K`（macOS）或 `Ctrl+K`（Windows/Linux）打开命令面板。在关键词前加前缀可缩小范围：

| 搜索范围 | 短前缀 | 完整别名 |
| --- | --- | --- |
| Spaces | `a:` | `space:`、`spaces:` |
| 对话（Chats） | `s:` 或 `t:` | `chat:`、`chats:`、`session:`、`sessions:`、`turn:`、`turns:` |
| 标签 | `l:` | `label:`、`labels:` |
| 命令 | `c:` | `command:`、`commands:` |

使用标签前缀时，第一个词会被解析为标签路径，后面的文字用于在该标签下继续筛选（例如 `l:bug/ui login`）。

终端下使用 `cohub search` 检索 Space、对话与标签条目：

```bash
cohub search "release notes"
cohub -s <space> search "bug" --types chat --limit 10
cohub search "login" --types label --label-ref bug
cohub search "design review" --json
```

`--types` 支持用逗号组合 `chat`、`space`、`label`；`--limit` 取值 `1`–`50`（默认 `20`）；用 `--space-id <space>` 或 `-s <space>` 限定单个 Space。

## 邀请奖励

在 **设置 → 邀请奖励**（`/settings/referrals`）可以复制或分享个人邀请链接（`https://cohub.live/referrals/<code>`）。

### 奖励规则

- **奖励金额**：从未在 Cohub 付费的好友领取你的链接后，在 **30 天** 内完成首次付费且不低于 **$8.00**，双方各得 **$5.00** Cohub 积分。
- **仅限首次付费**：网页付款按折扣后的实付金额计算；应用内购买不论商店币种，都按商品的美元标价计算；Space 钱包充值不计入。首次付费低于 $8.00 时邀请即为未达标。
- **谁可以领取**：尚未付费的账户，新老用户均可。不能领取自己的链接，且每个账户只能绑定一次邀请关系。
- **概览统计**：页面展示已生效数量（处理中 + 已发放）、待付费数量和累计获得积分。

每条邀请记录的状态含义如下：

| 状态值 | 界面显示 | 含义 |
| --- | --- | --- |
| `pending` | 待处理 / 截止日期 | 已领取链接，等待好友在 30 天内完成首次付费 |
| `qualified` | 处理中 | 已完成首付，正在发放积分 |
| `rewarded` | 已发放 | 积分已到账 |
| `expired` | 已过期 | 超过 30 天未完成首次付费 |
| `ineligible` | 未达标 | 首次付费低于 $8.00，或在领取链接前已付费 |
| `capped` | 已达上限 | 该邀请达到奖励上限 |

### 用 CLI 查看与更换链接

```bash
cohub referrals
cohub referrals ls
cohub referrals rotate --yes
```

在设置页点击 **更换链接** 或运行 `cohub referrals rotate` 会生成新邀请码并立即让旧链接失效。已领取的记录不受影响，但之后打开旧链接会返回不存在。非交互式终端中需传 `--yes`（`-y`）确认更换。

## 活动、榜单与更新日志

- **账户活动**（**设置 → 活动**，`/settings/activity`）：查看你跨所有 Space 的 token 用量、费用、请求次数与每日热力图（网页端默认展示最近 365 天）。终端下可用：
  ```bash
  cohub me activity --days 7
  cohub me activity --from 2026-01-01 --to 2026-02-01
  cohub me sessions --all
  ```
  `cohub me activity` 默认统计最近 30 天；`cohub me sessions` 列出你在各 Space 中创建的对话（默认隐藏已归档对话，加 `--archived` 或 `--all` 可查看）；加 `--pinned` 按置顶顺序列出你置顶的对话。
- **Trending 榜单**（`/trending`）：公开排行页，包含 **LLM**（按 token 排行）和 **Generation**（按生成请求数排行）两个榜单，均可按 **Spaces**、**Users**、**Models** 三个维度切换。
- **更新日志**（`/changelog`）：公开的 Cohub 平台更新记录。

## 提交反馈

- **网页端**：从侧边栏菜单打开 **反馈**，填写说明并可选择文件或直接粘贴截图；默认勾选 **附带调试日志**，会附上当前页面 URL、视口尺寸、语言、网页版本号和在线状态。
- **CLI**：`cohub feedback` 可从参数或标准输入读取内容；可重复传 `-f` / `--file <path>` 附加文件，传 `--runtime-logs` 会附带目标 Space 最近最多 5 MiB 的本地 Runtime 诊断事件。CLI 版本、操作系统、环境、账户和 `COHUB_*` 上下文会自动附带，不会附带当前工作目录路径。

```bash
cohub feedback "Board export clips text" -f board.png -f export.log
cohub feedback --runtime-logs "Local runtime stopped syncing"
```

## 边界与常见错误

| 现象或报错 | 原因与处理 |
| --- | --- |
| 修改用户名返回 `429`（`username_change_too_soon`） | 首次改名后每 12 小时只能修改一次；等到报错中的 `nextAllowedAt` 时间后再试。 |
| 用户名校验失败或返回 `409` | 用户名已被占用、属于保留词，或不符合 1–39 位 `[a-z0-9-]` 规则（不能首尾或连续使用连字符）。请更换其他名称。 |
| `cohub profile update` 报错 `Nothing to update` | 未传 `--username` 或 `--display-name`，至少指定其中一个选项。 |
| 头像上传提示格式不支持 | 仅接受 JPEG、PNG、GIF 或 WebP 图片，转换格式后再上传。 |
| 删除标签返回 `403`（`label cannot be deleted`）或 `400`（`delete child labels first`） | 系统内置标签不能删除；删除父级自建标签前，需先删除或移出其子标签。 |
| 领取邀请链接返回 `409`（`this is your referral link` / `referrals are for users making their first payment` / `a different referral was already applied`） | 邀请仅限尚未付费的账户，每个账户只能绑定一次，且不能领取自己的链接。 |
| 打开邀请链接返回 `404`（`referral not found`） | 邀请码无效，或邀请人已更换链接；向邀请人索取最新链接。 |
| `cohub referrals rotate` 报错 `Confirmation required` | 非交互式环境中更换链接必须加 `--yes`（`-y`）。 |
| `cohub me activity` 报错 `Invalid range` | 使用 `--to` 时必须同时提供 `--from`，且 `--days` 不能与 `--from`/`--to` 混用。 |
| `cohub feedback` 提示 `Cannot attach <path>` 或 `Cannot attach Runtime logs` | 附件路径不存在或不是文件，或者目标 Space 没有可读的本地 Runtime 诊断日志。 |

## 下一步

- [计费、Space 钱包与商业化](/zh/docs/account/billing-and-wallet) — 积分余额、订阅方案、Space 钱包与账单流水
- [收件箱与通知](/zh/docs/account/inbox-and-notifications) — 收件箱处理、推送与邮件摘要
- [Spaces](/zh/docs/workspace/spaces) — 公开路径、成员角色与工作区设置
- [CLI](/zh/docs/developers/cli) — 登录鉴权、全局参数与完整命令组
