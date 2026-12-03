---
title: Mods、Skills 与提示模板
description: 通过只读挂载的 Space Mods、Home Space 用户规则、SKILL.md 技能包与斜杠命令提示模板，在多个 Space 之间复用文件、系统指令与工作流。
seoDescription: 在 Cohub 中通过 Space Mods 只读挂载共享资源到 /mods，从 Home Space 发布用户规则，编写 SKILL.md 技能与 /命令 提示模板，并掌握四层配置覆盖优先级、CLI 命令与常见错误排查。
---

这页说明如何在不重复复制文件的前提下，把规则、脚本、技能和常用指令复用到多个 Space：将其他 Space 以只读方式挂载为 **Space Mod**，从 **Home Space** 发布个人默认规则，用 **Skills**（`/skill:<name>`）封装专项任务说明，以及用 **提示模板**（`/<name>`）定义可带参数的斜杠命令。

## 四层配置与覆盖优先级

Cohub 从四个作用域加载指令、Skills 与提示模板。当不同层级定义了同名的 Skill、提示模板或相冲突的规则时，后加载的层级覆盖前者：

`platform` < `mods` < `user`（Home Space）< `project`（当前 Space `/workspace`）

| 作用域 | 来源位置 | Sandbox 内路径 | 生效方式 |
| --- | --- | --- | --- |
| `platform` | 平台托管默认配置 | `/configs/platform` | 由平台统一维护 |
| `mods` | 各启用 Mod Space 的最新 Save 快照 | `/mods/<mountSlug>`（只读） | 增删/开关会重启 Sandbox；Mod 内容随其最新 Save 更新 |
| `user` | 从你的 Home Space（别名为 `home`）发布 | `/configs/user`（只读） | 在 Home Space 创建一次 Save |
| `project` | 当前 Space 工作区 | `/workspace` | 在当前 Space 实时生效 |

### 系统提示词组装顺序

每轮 Agent 对话开始时，Cohub 按如下规则组装系统提示词：

- **基础 `SYSTEM.md`（按顺序命中首个即止）：** `/workspace/.agents/SYSTEM.md` → `/configs/user/.agents/SYSTEM.md` → `/configs/platform/agent/SYSTEM.md`（均不存在时回退为 `"You are a helpful assistant."`）。
- **`APPEND_SYSTEM.md`（按顺序全部拼接）：** 平台层 → 各已启用 Mod 的 `.cohub/APPEND_SYSTEM.md` → 用户层 `.agents/APPEND_SYSTEM.md` → 项目层 `.agents/APPEND_SYSTEM.md`。
- **上下文文件（`AGENTS.md`、`CLAUDE.md`）：** 依次从 `/configs/user`、各已启用 Mod 根目录（`/mods/<mountSlug>`）和 `/workspace` 加载，遵循 `platform < mods < user < project` 优先级。

### 用户规则（Home Space）

个人全局配置存放在你的 **Home Space**（Space 别名为 `home`）。每次在 Home Space 创建 Save 时，Cohub 会按白名单将以下路径发布到各个 Space 的 `/configs/user`：

- `AGENTS.md`
- `CLAUDE.md`
- `.agents/`（含 `.agents/SYSTEM.md`、`.agents/APPEND_SYSTEM.md`、`.agents/skills/`、`.agents/prompts/`）
- `.cohub/`

在网页端的 **设置 → 用户规则**（Settings → User Rules）中，你可以只读预览当前已发布的 Home Space `AGENTS.md` 内容与最近发布时间，并一键跳转打开 Home Space 编辑。

```bash
# 在 Home Space 创建 Save，发布更新后的用户规则、技能或提示模板
cohub -s home spaces checkpoints create "Update user rules and skills"
```

## Space Mods

**Space Mod** 将另一个 Space 的最新 Save 快照以只读方式挂载到当前 Space Sandbox 的 `/mods/<mountSlug>` 目录。Mod Space 本身就是普通 Space——只要你对目标 Space 具备文件查看权限（`file.view.filtered`），就可以将其挂载为 Mod。

### Mod 可以提供的内容

启用后，Mod 可以向目标 Space 提供以下五类能力：

- **只读文件：** 位于 `/mods/<mountSlug>` 下的脚本、参考文档、模板或工具。
- **系统指令：** `.cohub/APPEND_SYSTEM.md`、`AGENTS.md` 与 `CLAUDE.md`。
- **Skills：** `.agents/skills/**/SKILL.md`。
- **提示模板：** `.agents/prompts/*.md`。
- **模型配置覆写：** `.cohub/models.json`（按挂载顺序读取各已启用 Mod 最新 Save 中的配置；格式错误的 JSON 会记录告警并忽略，不会中断对话）。

新建 Space 时也可以直接挂载默认的 **Cohub Base** Mod（挂载别名 `cohub_base`）。

### 在网页端与 CLI 中管理 Mods

- **网页端：** 进入 Space 的 **设置 → 环境 → 挂载的 Space**（Settings → Environment → Mounted spaces），可查看已挂载 Mod、复制 Mod Space UUID、填入 UUID 添加 Mod、启停或移除 Mod。
- **CLI：** 通过 `cohub spaces mods` 管理目标 Space 的挂载：

```bash
# 查看已挂载的 Mods 及其 /mods/<slug> 路径
cohub -s <space> spaces mods ls

# 挂载另一个 Space 作为 Mod（可指定显示名称和挂载别名）
cohub -s <space> spaces mods add <modSpaceId> --name "Team Base" --slug team_base

# 停用、启用或移除已挂载的 Mod（加 -y 跳过重启确认提示）
cohub -s <space> spaces mods disable <modId> -y
cohub -s <space> spaces mods enable <modId> -y
cohub -s <space> spaces mods rm <modId> -y
```

### 权限、挂载别名与 Sandbox 重启

- **权限要求：** 仅 Space **Host**（拥有 `mod.manage` 权限）可以添加、启用、停用或移除 Mod；**Builder**（仅 `mod.view`）只能查看已挂载的 Mod；**Guest** 既不能查看也不能管理。挂载时，操作者还必须对目标 Mod Space 具备读权限（`file.view.filtered`）。
- **挂载别名（`mountSlug`）：** 须为 1–63 位小写字母、数字、连字符或下划线（`^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$`），且在当前 Space 内唯一。未指定时会自动根据 Mod Space UUID 生成唯一别名。
- **Sandbox 重启：** 添加、启用、停用或移除 Mod 都会重启当前 Space 的 Sandbox 以重新挂载 `/mods`，这可能会中断正在运行的命令或 Agent 回合。网页端与 CLI 默认都会先弹出确认提示（CLI 可传 `-y` / `--yes` 跳过）。

## Skills

**Skill** 是存放在 `.agents/skills/` 下、包含 `SKILL.md` 文件（以及配套脚本或参考资料）的目录。Cohub 会递归扫描 `.agents/skills/`（跳过以 `.` 开头的隐藏目录），遇到 `SKILL.md` 即识别为一个 Skill 根目录。

### 文件格式与 Frontmatter

```markdown
---
name: release-notes
description: 根据已合并的 Pull Request 整理面向用户的发布说明。
disable-model-invocation: false
---

查看上一个标签以来的提交，归类用户可见变更，忽略内部重构。
```

- `name`（可选）：默认取所在目录名，须匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`。
- `description`（可选）：展示在 Agent 技能列表与 CLI 输出中；未填写时默认取正文首个非空行（截断至 80 字符）或技能名。
- `disable-model-invocation`（可选布尔值，默认 `false`）：设为 `true` 时，该 Skill 不会出现在 Agent 的自动 `<available_skills>` 提示列表中，但仍可通过 `/skill:<name>` 显式调用。
- **长度上限：** `SKILL.md` 内容上限为 **100,000 字符**（超出部分会被截断）。

### 调用与查看 Skills

- **自动发现：** 未禁用模型调用的 Skill 会以名称、描述和文件路径的形式注入系统提示词，Agent 在任务匹配时按需读取 `SKILL.md`。
- **显式斜杠调用：** 在对话中以 `/skill:<name> [参数]` 开头，系统会直接展开该 Skill 正文，并将相对路径基准指向该 Skill 所在目录。
- **CLI 查看：**

```bash
# 列出指定 Space 合并后的全部可用 Skills（含 scope 或 mod:<slug> 来源）
cohub skills ls --space <space>
cohub skills ls --space <space> --json
```

如需将 Cohub 官方 CLI Skills 安装到本机其他外部编程 Agent，可运行：

```bash
npx skills add netaart/cohub
```

### 运行环境可达性

- **云端 Sandbox 与 Cohub 本地 Sandbox** 可以访问全部四层作用域（`platform`、`mod`、`user`、`project`）。
- **本机原生外部 Harness**（如直接运行在宿主机的 Pi / Codex）只能访问当前工作区内的 `project` 级 Skills。不可达的作用域会在合并前被过滤，不会覆盖可达的同名 Skill，也不会暴露失效路径。

## 提示模板

**提示模板（Prompt templates）** 是存放在四个作用域 `.agents/prompts/<name>.md` 中的 Markdown 文件。去掉 `.md` 后缀的文件名即对应斜杠命令 `/<name>`。

### 文件格式、Frontmatter 与变量替换

```markdown
---
description: 按指定路径和受众生成变更摘要
argument-hint: <path> <audience>
category: writing
quick-action: true
button-label: 生成摘要
order: 10
---

Space: {{cohub.space.id}}
Session: {{cohub.session.id}}
阅读 $1 并面向 $2 写一段简短摘要。
补充说明：${@:3}
```

支持的 Frontmatter 字段：

- `description`：展示在命令补全与 `cohub prompts ls` 中（未填写时取正文首个非空行前 80 字符或模板名）。
- `argument-hint`：界面中展示的参数提示。
- `category`：可选分组标签。
- `quick-action`（或 `quickAction`）：设为 `true` 时，在网页端聊天输入框上方展示为快捷操作按钮。
- `button-label`（或 `buttonLabel`）：快捷操作按钮的自定义文案。
- `order`：快捷操作按钮的排序权重（数字越小越靠前）。

支持的模板变量：

- **系统变量：** `{{cohub.session.id}}`、`{{cohub.space.id}}`、`{{cohub.user.uuid}}`。
- **参数替换：** `$1`、`$2` 等位置参数（支持单引号和双引号包裹带空格的参数），`${@:N}` 与 `${@:N:L}` 切片参数，以及完整参数文本 `$ARGUMENTS` 或 `$@`。

### 调用与查看提示模板

- 在 Chat 中输入 `/<name> [参数]` 即可展开并发送。以 `/skill:` 开头的输入不会走提示模板展开，而是由 Skills 机制处理。
- 在 CLI 中查看当前可用模板：

```bash
cohub prompts ls --space <space>
cohub prompts ls --space <space> --json
```

## 边界与常见错误

### 限制与缓存机制

- **Mod 别名与名称：** `mountSlug` 长度 1–63（`^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$`）；显示名上限 255 字符。
- **Skill 限制：** 名称须匹配 `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`；`SKILL.md` 正文截断上限 **100,000 字符**。
- **提示模板扫描范围：** 仅读取 `.agents/prompts/` 根目录下的 `.md` 文件，不递归扫描子目录。
- **目录缓存：** `platform`、`user`、`mods` 的 Skills 与提示模板目录会在 Redis 中缓存 **24 小时**（按 checkpoint 元数据与目录修订变化自动失效）；当前 Space 工作区（`project`）文件直接从工作区读取。Mod 的 `.cohub/models.json` 在每个 Space 内缓存 15 秒。

### 常见错误与排查

| 错误 / 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| `space cannot mount itself as a mod` | `modSpaceId` 与当前 Space ID 相同。 | 改用其他 Space 作为 Mod 来源。 |
| `mod space is already mounted` / `mountSlug is already used in this space` | 目标 Mod 已挂载，或挂载别名在当前 Space 内冲突。 | 复用已有 Mod 记录，或通过 `--slug` 指定新的唯一别名。 |
| `missing file.view.filtered permission for mod space` / `403` | 对目标 Mod Space 无读权限，或你在当前 Space 不是 Host（缺少 `mod.manage`）。 | 确认你对 Mod Space 有读权限，且在当前 Space 拥有 Host 角色。 |
| 修改 Mod 后正在执行的命令或 Agent 回合中断 | 变更 Mod 会触发 Sandbox 重启（`space_mods_changed`）以重新挂载 `/mods`。 | 等待活跃回合结束后再增删或开关 Mod。 |
| Home Space 改完后「用户规则」或其他 Space 未生效 | 尚未在 Home Space 创建 Save，或文件未放在发布白名单路径中。 | 将文件放在 Home Space 的 `AGENTS.md`、`CLAUDE.md`、`.agents/` 或 `.cohub/` 下，并创建一次 Save。 |
| Skill 未自动出现或 `/skill:<name>` 报错不可用 | 名称不合规、设置了 `disable-model-invocation: true`，或运行在仅能访问 `project` 作用域的本机原生 Harness 中。 | 检查 `SKILL.md` 命名与 `cohub skills ls --space <space>`；原生 Harness 请将 Skill 放进 `/workspace/.agents/skills/`。 |
| `/<command>` 未按预期展开 | 文件未以 `.md` 直接放在 `.agents/prompts/` 下、命令以 `/skill:` 开头，或被更高优先级作用域的同名模板覆盖。 | 运行 `cohub prompts ls --space <space>` 核对生效的作用域与准确命令名。 |

## 下一步

- [Spaces](/zh/docs/workspace/spaces) — Space 角色、设置与 Home Space 说明
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 了解 `/workspace`、`/mods` 挂载与 Sandbox 重启行为
- [Saves](/zh/docs/workspace/saves) — 通过创建 Save 发布 Mod 快照与 Home Space 用户规则
- [本地 Runtime](/zh/docs/workspace/local-runtime) — 本机运行时的挂载映射与 Skill 可达范围
- [CLI](/zh/docs/developers/cli) — `cohub` 完整命令行参考
