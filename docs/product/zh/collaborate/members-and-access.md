---
title: 成员、邀请与权限
description: 管理 Space 的 host、builder、guest 三级角色权限、邀请链接、默认访问策略与访客页、单条 Chat 公开分享覆盖、应用长期访问撤销，以及资源引用查询。
seoDescription: 管理 Cohub Space 的 host、builder、guest 角色权限矩阵，配置成员与邀请链接、登录用户与匿名访客默认访问策略、自定义访客页、单条 Chat 公开分享覆盖、应用长期访问撤销，以及通过 cohub references 查询协作引用与文件热度。
---

这页说明如何通过成员角色、邀请链接、Space 默认访问策略与自定义访客页、单条 Chat 访问覆盖、应用长期访问管理以及资源引用查询，精确控制谁可以在 Cohub Space 中查看、编辑、执行命令或管理配置。

## 角色与权限矩阵

每个 Space 有三级角色，权限由低到高依次为：`guest`（访客）< `builder`（构建者）< `host`（主持人）。

权限判定按以下优先级解析：

1. **显式 Space 成员身份** 始终优先于 Space 级与 Chat 级的默认访问策略。
2. **单条 Chat 访问覆盖**（当该 Chat 单独配置了策略时）对非成员生效，覆盖 Space 级默认策略。
3. **Space 级默认访问策略** 在无 Chat 覆盖时对非成员生效：已登录非成员取 `signed_in_user`，若该项未设置（`null`）则回退到 `anonymous_user`；匿名访客只取 `anonymous_user`。

下表对应 `@cohub/core/permissions` 中定义的完整权限矩阵：

| 能力范围 | 对应权限标识 | `host` | `builder` | `guest` |
| --- | --- | --- | --- | --- |
| **Space 查看与配置** | `space.view` | 支持 | 支持 | 支持 |
| | `space.edit`（资料、环境变量、配置、访客页） | 支持 | 不支持 | 不支持 |
| **标签（Labels）** | `space.label.view` | 支持 | 支持 | 支持 |
| | `space.label.assign`（为资源贴标签） | 支持 | 支持 | 不支持 |
| | `space.label.manage`（新建/编辑/删除标签） | 支持 | 不支持 | 不支持 |
| **Chats 与对话轮次** | `session.view` | 支持 | 支持 | 支持 |
| | `session.edit`、`session.prompt.readonly`、`session.prompt.fullaccess`、`session.access.manage` | 支持 | 支持 | 不支持 |
| **多模态生成** | `generation.create` | 支持 | 支持 | 不支持 |
| **工作区文件** | `file.view.filtered`（自动隐藏 `.git/` 及根目录 `.gitignore` 匹配路径） | 支持（由 `file.view` 覆盖） | 支持（由 `file.view` 覆盖） | 支持 |
| | `file.view`（完整只读）、`file.edit` | 支持 | 支持 | 不支持 |
| **Saves（快照）** | `checkpoint.view` | 支持 | 支持 | 支持 |
| | `checkpoint.edit` | 支持 | 支持 | 不支持 |
| **成员与访问策略** | `member.view` | 支持 | 支持 | 不支持 |
| | `member.manage`（成员、邀请链接、Space 访问策略、撤销他人的应用长期访问） | 支持 | 不支持 | 不支持 |
| **资源引用索引** | `references.view` | 支持 | 支持 | 不支持 |
| **外部消息渠道** | `channel.view` | 支持 | 支持 | 不支持 |
| | `channel.manage`（添加、配置、移除；添加连接、修改其应答范围或允许的动作还要求是该连接的所有者） | 支持 | 不支持 | 不支持 |
| **定时任务与运行记录** | `cronjob.view`、`cronjob.manage`、`taskrun.view` | 支持 | 支持 | 不支持 |
| **Sandbox 与命令** | `sandbox.view`、`command.execute` | 支持 | 支持 | 不支持 |
| | `sandbox.manage` | 支持 | 不支持 | 不支持 |
| **Mods** | `mod.view` | 支持 | 支持 | 不支持 |
| | `mod.manage` | 支持 | 不支持 | 不支持 |
| **Apps 与商业化** | `app.manage` | 支持 | 支持 | 不支持 |
| | `space.commerce.view`、`space.commerce.manage` | 支持 | 不支持 | 不支持 |

## 管理成员

仅 Space `host`（具备 `member.manage` 权限）可以新增、调整或移除成员；`builder` 与 `host`（具备 `member.view`）可以查看成员列表。

### 在 Web 界面操作

进入 **Space 设置 → 访问权限 → 成员**：

- 点击成员昵称下方的用户 UUID 即可复制。
- 在成员行右侧下拉框切换 **访客** / **构建者** / **主持人**，或点击 **移除成员** 将其移出。
- 如果已知对方账号，可在列表底部直接粘贴 **用户 UUID**、选择角色并点击 **Add** 添加，无需走邀请链接。

### 使用 CLI 管理

`cohub spaces members` 提供 `ls`（别名 `list`）、`update` 和 `remove` 三个子命令。底层接口 `PUT /api/spaces/:id/members` 按 `userId` 执行插入或更新，因此无论是按 UUID 添加新成员还是修改已有成员角色，都使用 `update`（没有单独的 `add` 子命令）：

```bash
# 查看当前成员与角色
cohub -s <space-id> spaces members ls
cohub -s <space-id> spaces members ls --json

# 按用户 UUID 添加成员，或变更已有成员角色（host | builder | guest）
cohub -s <space-id> spaces members update <user-uuid> builder

# 从 Space 移除指定成员
cohub -s <space-id> spaces members remove <user-uuid>
```

**降级或移除时的联动清理：** 当某位成员被降级为更低角色或被移出 Space 时，此 Space 中使用该成员连接的所有外部消息渠道都会被自动移除；连接本身仍保留在该成员的账号下。

## 邀请链接

拥有 `member.manage` 权限的 `host` 可以创建可复用或限次数的邀请链接，省去逐个收集用户 UUID 的步骤。

### 在 Web 界面操作

在 **Space 设置 → 访问权限** 右上角点击 **邀请** 打开 **创建邀请链接** 面板：

- **角色：** `构建者`（默认）、`访客` 或 `主持人`。
- **有效时长：** `1 天`、`7 天`（默认）、`14 天`、`30 天` 或 `永不过期`（选择 **主持人** 时禁用永不过期，Host 邀请链接最长有效期为 30 天）。
- **最大使用次数：** 填 `0` 表示不限次数（默认），或填写 `1`–`10000` 之间的整数。

创建后链接会自动复制到剪贴板并展示在 **邀请链接** 列表中，可随时复制、撤销，或切换 **显示已失效** / **隐藏已失效** 查看已撤销、已用尽或已过期的记录。

### 使用 CLI 管理

```bash
# 创建默认邀请链接（builder 角色、7 天有效、不限次数）
cohub -s <space-id> spaces invites create

# 创建 14 天有效、最多 25 人使用的 guest 邀请链接
cohub -s <space-id> spaces invites create --role guest --days 14 --max-uses 25 --json

# 创建永不过期的 builder 邀请链接（host 角色不可用）
cohub -s <space-id> spaces invites create --role builder --never-expires

# 仅列出有效链接，或加 --all 同时包含已撤销/已用尽/已过期链接
cohub -s <space-id> spaces invites ls
cohub -s <space-id> spaces invites ls --all --json

# 按邀请码撤销链接（非交互终端必须传 --yes）
cohub -s <space-id> spaces invites revoke <invite-code> --yes
```

### 接受邀请的规则

- 接受邀请链接前必须先登录 Cohub 账号。
- 接受邀请**绝不会降低**已有成员的角色：若用户当前已拥有相同或更高角色，系统保留其原有角色且不消耗该链接的 `useCount`。
- 若邀请角色高于用户当前角色（例如 `guest` 接受 `builder` 邀请），系统会将其升级为新角色并扣减一次可用次数。

## Space 默认访问策略与自定义访客页

默认访问策略决定未加入成员列表的访问者打开 Space 时拥有什么权限。

### 登录用户与匿名访客策略

在 **Space 设置 → 访问权限** 中配置两项默认规则：

- **登录用户**（任何已登录 Cohub 的用户）：可选 **无权限**（`null`）、**访客**（`guest`）或 **构建者**（`builder`）。
- **匿名访客**（无账号的访客）：可选 **无权限**（`null`）或 **访客**（`guest`）。

使用 CLI（`cohub spaces access`）：

```bash
# 查看当前 Space 默认访问策略
cohub -s <space-id> spaces access get
cohub -s <space-id> spaces access get --json

# 单独更新某一项或同时更新两项；未传入的选项保持原值不变
cohub -s <space-id> spaces access set --signed-in builder
cohub -s <space-id> spaces access set --anonymous guest --json
cohub -s <space-id> spaces access set --signed-in null --anonymous null
```

`cohub spaces access set`（对应 `PATCH /api/spaces/:id/access`）采用部分更新语义：未传的选项不会被覆盖清空；若 `--signed-in` 与 `--anonymous` 都未传，则直接报错 `Nothing to update`。

### 自定义访客页（`--guest-app`）

无权限访问者打开 Space 地址，或非成员打开该 Space 的邀请链接时，默认看到系统的访客占位页；你也可以将其替换为一个自定义 App。

- **准入条件：** 必须是**同一 Space 内**、状态为**已发布（`published`）**且可见性为 **`public`** 的 App。
- **权限要求：** 需要 `space.edit`（`host`）。
- **Web 界面：** 在 **Space 设置 → 访问权限 → 访客页** 下拉框中选择 **默认** 或符合条件的公开 App。
- **CLI：** 通过 `cohub spaces config <space> --guest-app <app>` 设置（支持传 App ID、App slug，或传 `none` 恢复默认）：

```bash
# 查看当前 Space 配置（包含 guest.appId）
cohub spaces config <space-id>

# 将本 Space 的公开 App 设为访客页
cohub spaces config <space-id> --guest-app welcome

# 恢复为默认访客页
cohub spaces config <space-id> --guest-app none
```

## 单条 Chat 访问覆盖

`builder` 和 `host`（具备 `session.access.manage` 权限）可以为单条 Chat 开启公开只读访问，而无需放开整个 Space 的权限。

### 在 Web 界面操作

打开目标 Chat，点击顶部工具栏的 **Share**（已公开时显示 **Shared**）打开 **分享会话** 弹窗：

- 打开 **Access** 开关会为该 Chat 写入匿名访客只读覆盖（`PATCH /api/sessions/:id/access`，`anonymous_user: "guest"`）。
- 关闭开关会删除该 Chat 的访问覆盖（`DELETE /api/sessions/:id/access`），使其重新继承 Space 的默认策略。
- 可在同一弹窗中复制会话直链或展开二维码。

### 使用 CLI 管理

```bash
# 查看某条 Chat 当前的访问覆盖
cohub spaces sessions access get <session-id> --json

# 为单条 Chat 开启匿名访客（guest）只读访问
cohub spaces sessions access set <session-id> --anonymous guest

# 移除覆盖，回退为继承 Space 默认访问策略
cohub spaces sessions access remove <session-id>
```

无论单条 Chat 是否设置了访问覆盖，Space 显式成员访问该 Chat 时始终沿用自己在 Space 中的成员角色。

## 应用长期访问（Offline App access）

当成员为某个已发布 App 授予离线权限范围（offline scopes）后，该 App 的 Actions 可以在无人在线时继续访问当前 Space。

### 在 Web 界面操作

进入 **Space 设置 → 访问权限 → 应用长期访问**，列表展示已获长期访问权限的 App 名称、授权人（**… 授权**）以及具体权限范围。

- Space 成员可以看到当前 Space 下全部应用长期访问记录。
- 非成员只能看到自己亲自授权的记录。
- 授权人本人或任意 Space `host`（`member.manage`）均可点击 **撤销长期访问**。

### 使用 CLI 管理

```bash
# 列出当前 Space 的所有应用长期访问授权
cohub -s <space-id> spaces app-access ls
cohub -s <space-id> spaces app-access ls --json

# 按授权 ID 撤销长期访问
cohub -s <space-id> spaces app-access revoke <grant-id>
```

撤销操作**只终止离线长期访问**（清空该授权记录的 `offlineScopes`），不会撤销该成员交互式使用该 App 时的个人授权。

## 查询资源引用（`cohub references`）

`cohub references` 用于查询协作关系与文件访问热度索引，覆盖 Turn、Chat、Space 和 Save（Checkpoint）四类资源。调用需要 `references.view` 权限（`host` 与 `builder` 可用，`guest` 会被拒绝）。

### 列出与某资源相关的引用边（`cohub references query`）

```bash
# 查询指向某个 Space 的站内提及与工具调用
cohub references query space:<space-uuid> --direction in --kinds mention,tool_call
cohub references query session:<session-uuid> --json

# 查看某个 Turn 读写过哪些文件
cohub references query turn:<turn-uuid> --kinds agent_tool_file_read,agent_tool_file_write

# 查看某个 Save（checkpoint）向外产生的引用
cohub references query checkpoint:<checkpoint-uuid> --direction out --days 30 --limit 100
```

`query <source>` 参数说明：

- `<source>`：格式必须为 `turn:<uuid>`、`session:<uuid>`、`space:<uuid>` 或 `checkpoint:<uuid>`。
- `--direction <dir>`：`out`、`in` 或 `both`（默认 `both`）。跨 Space 的入向引用会按来源 Space 的 `space.view` 权限过滤，只返回你有权查看的来源。
- `--kinds <kinds>`：以逗号分隔筛选引用类型，共 4 类 13 种：
  - **结构关系：** `session_fork`、`space_fork`、`checkpoint_fork`、`mod`
  - **内容引用：** `mention`、`tool_call`
  - **触发因果：** `turn_trigger`
  - **文件访问：** `agent_tool_file_read`、`agent_tool_file_write`、`agent_tool_file_edit`、`agent_tool_file_ls`、`agent_tool_file_find`、`agent_tool_file_grep`
- `--days <n>`：仅统计最近 `1`–`365` 天内出现过的引用。
- `--limit <n>`：最多返回 `1`–`500` 条记录（默认 `200`）。

### 按 Space 聚合统计（`cohub references aggregate`）

```bash
# 按引用类型汇总 Space 内的引用分布
cohub references aggregate <space-id> --json

# 统计最常被读取的工作区文件（文件目标格式为 {spaceId}:{path}）
cohub references aggregate <space-id> --group-by target --kinds agent_tool_file_read --limit 20

# 查看近 30 天按天聚合的引用趋势
cohub references aggregate <space-id> --group-by day --days 30
```

`<space>` 支持传入 Space ID、`home`、你拥有的 slug 或 `username/slug`。`--group-by` 支持 `kind`（默认）、`targetType`、`target`、`sourceType` 和 `day`。

## 边界与常见报错

- **不能降级或移除最后一位 Host（HTTP 400）：** 每个 Space 至少保留一名 `host`，尝试降级或移除唯一 Host 会返回 `cannot demote the last host` 或 `cannot remove the last host`。
- **管理操作权限不足（HTTP 403）：** 成员变更要求 `member.manage` 且当前角色必须是 `host`；邀请链接与 Space 默认访问策略要求 `member.manage`；修改访客页（`--guest-app`）要求 `space.edit`。
- **降级或移除成员会自动移除渠道：** 成员角色下调或被移出后，该 Space 中使用其连接的外部消息渠道会立即被移除。
- **邀请链接参数限制与失效状态：**
  - `--days` 必须是 `1`–`30` 的整数；`--max-uses` 必须是 `0`–`10000` 的整数。
  - 同时传 `--days` 和 `--never-expires` 会报错 `Conflicting options`。
  - `host` 角色传 `--never-expires` 会被拒绝（`Host invite links expire within 30 days`）。
  - 在非交互脚本中执行 `cohub spaces invites revoke <code>` 必须加 `-y` / `--yes`。
  - 访问或接受不存在、已过期、已撤销或已达使用上限的邀请链接会返回 HTTP `410`。
- **访问策略角色校验（HTTP 400）：**
  - Space 级与 Chat 级的 `anonymous_user` 均只允许 `guest` 或 `null`（`access role must be guest or null`）。尽管 `cohub spaces sessions access set --help` 提示列出 `host|builder|guest|null`，服务端接口会拒绝匿名访客设为 `host` 或 `builder`。
  - `signed_in_user` 只允许 `builder`、`guest` 或 `null`（不能通过默认策略授予 `host`）。
  - 执行 `cohub spaces access set` 时若未提供任何标志，会报错 `Nothing to update`。
- **访客页 App 不符合条件（HTTP 400）：** `cohub spaces config <space> --guest-app <app>` 要求目标 App 属于当前 Space、已发布且可见性为 `public`，否则返回 `guest_app_invalid`。若已绑定的访客页 App 后续被下架或改为 `space` 可见性，访客会自动回退到默认页，设置页显示 **App 不可用**。
- **应用长期访问接口限制（HTTP 403 / 404）：** App Action 执行令牌本身无权调用 `spaces app-access ls` 或 `revoke`。非 Host 成员只能撤销自己创建的长期访问授权，尝试撤销他人授权返回 `403`。
- **引用查询权限与范围：** `cohub references` 需要 `references.view`（`guest` 返回 `403`）；`--days` 钳制在 `1`–`365`，`--limit` 钳制在 `1`–`500`；非法的 `<source>` 格式或未知 `--kinds` 值会在客户端校验阶段直接报错。

## 下一步

- [Spaces](/zh/docs/workspace/spaces) — 创建与管理 Space 设置、环境变量及 Sandbox 配置
- [Chats](/zh/docs/workspace/chats) — 在 Space 内组织多条对话、标签、分叉与公开分享会话
- [Apps](/zh/docs/create/apps) — 发布可作为自定义访客页使用的公开 App
- [App 开发](/zh/docs/developers/apps) — 了解 App 权限范围、访客授权与离线 Action 授权机制
- [CLI](/zh/docs/developers/cli) — 安装认证、`-s` 指定目标 Space 及 `--json` 脚本化用法
