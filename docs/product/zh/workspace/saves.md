---
title: Saves
description: 创建不可变的 Space 存档（checkpoint），了解快照包含与排除规则、查看待保存变更与历史 Diff、浏览快照文件，以及从任意存档分叉新建 Space。
seoDescription: 在 Cohub 中创建不可变的 Space 存档（Save，CLI 与 API 称 checkpoint），了解快照包含与排除规则、预览待保存变更、对比历史 Diff、通过 CLI 浏览并读取快照文件，以及从任意存档分叉新建 Space。
---

本页说明 Save（在 CLI 与 API 中称为 **checkpoint**）会捕获与排除哪些内容，如何创建和查看 Save，如何对比待保存变更与历史 Diff，以及在不支持原地回滚的前提下如何从历史 Save 分叉新 Space 或提取文件。

## Save 捕获什么

Save 是 Space 中 `/workspace` 文件与 Board 的不可变快照，底层按 Git 对象格式存储，并由对象存储的 pack 与 manifest 承载。

| 对象 | 记录内容 | 主要用途 |
| --- | --- | --- |
| **Chat** | 对话轮次与工具调用记录 | 推理过程、协作迭代与任务历史 |
| **Save** | `/workspace` 文件与 Board 的不可变快照 | 固定里程碑、查看 Diff、读取历史文件与分叉新 Space |
| **App** | 已发布的单个文件、静态目录或监听端口 | 通过稳定 URL 对外分享成果 |

### Save 排除哪些内容

创建 Save 与 **查看更改** 预览共用同一套排除规则，确保预览列表与最终存档内容一致：

- **强制排除（即使用户 `.gitignore` 试图重新包含也会被排除）：** `.git/`、`**/.git/`、`.cohub/system/`、`**/.cohub/system/`（包含 `.cohub/system/setup/` 启动脚本日志）。
- **平台默认忽略：** `node_modules/`、`.pnpm-store/`、`.yarn/cache/`、`.yarn/unplugged/`、`.yarn/build-state.yml`、`.yarn/install-state.gz`、`.npm/`、`dist/`、`build/`、`.next/`、`.nuxt/`、`.svelte-kit/`、`.turbo/`、`.vercel/output/`、`.cache/`、`.parcel-cache/`、`vite.config.*.timestamp-*`、`tsconfig.tsbuildinfo`、`coverage/`、`.playwright/`、`test-results/`、`*.log`、`npm-debug.log*`、`yarn-debug.log*`、`pnpm-debug.log*`、`.DS_Store`、`Thumbs.db`。
- **非工作区状态：** Chat 对话历史、Sandbox 中正在运行的进程与内存、容器可写层中位于 `/workspace` 之外的临时文件，以及 Space 运行时设置均不包含在 Save 中。

### Home Space 与 Mod 的发布联动

- **Home Space（slug 为 `home`）：** 创建 Save 会发布用户级配置（`AGENTS.md`、`CLAUDE.md`、`.agents/`、`.cohub/models.json`、`.cohub/speech.json`、`.cohub/setup.sh`）。
- **Mod Space：** 创建 Save 会更新下游挂载该 Mod 的 Space 所读取的最新 checkpoint（包括 `.cohub/sandbox.json` 偏好）。
- 若快照本身创建成功，但配置发布失败（例如 JSON 格式错误或发布路径中存在符号链接），Save 会以带警告状态完成（`save_checkpoint_publish_warning`）。修复配置后重新创建一次 Save 即可。

## 创建 Save

### Web 端

1. 在 Space 中打开 **Saves**，进入 **新建存档**（**保存工作区**）。
2. 在 **查看更改** 下核对待保存的文件变更（若相对上一存档无改动会提示无更改，首次存档则按当前工作区直接保存）。
3. 按需填写 **描述**，说明本次里程碑的改动。
4. 提交后异步执行存档任务，可通过 **查看存档任务** 跟踪进度。

### CLI

先检查当前工作区相对最近一次 Save 的待保存变更，再创建 checkpoint：

```bash
cohub -s <space> spaces files diff [path] [--json]
cohub -s <space> spaces checkpoints create "milestone description" [--json]
```

`checkpoints create` 会将 Save 任务加入队列并立即返回 `taskRunId`。

### 并发限制

同一时间每个 Space 只能执行 **一个 Save 任务**：

- 若该 Space 已有处于 `pending` 或 `running` 状态的 `save_checkpoint` 任务，API 会直接返回当前任务的 `taskRunId`（`existing: true`）。
- 若并发请求撞上该 Space 的存档锁（`cohub:space:<spaceId>:save-checkpoint`），API 会返回 **HTTP 409**（`"Checkpoint save in progress."`，原因 `save_checkpoint_lock_busy`）。等待当前 Save 完成后再重试。

## 查看 Save、谱系与 Diff

### Web 端

打开任意 Save 详情页可以看到：

- **标识信息：** Save ID（**复制 ID**）与 Git commit hash（可复制）。
- **统计信息：** 文件总数、变更数、体积，以及新增、修改、删除、重命名计数。
- **谱系：** 是否为 **根存档**、其 **父级** Save 以及从该存档派生出的 **分叉**。
- **Diff 对比：** 默认展示 **对比父级** 的文件级差异，也可点击 **对比** 选择任意其他 Save 比较。

### CLI（`cohub spaces checkpoints`）

```bash
cohub -s <space> spaces checkpoints ls [--limit <n>] [--cursor <cursor>] [--json]
cohub -s <space> spaces checkpoints get <id> [--json]
cohub -s <space> spaces checkpoints ls-tree <checkpointId> [path] [--json]
cohub -s <space> spaces checkpoints show <checkpointId> <path> [--json]
cohub -s <space> spaces checkpoints diff <checkpointId> [path] [--base <checkpointId>] [--json]
```

- **`ls` / `list`：** 按时间倒序列出 Save，支持游标分页（API 默认每页 `20` 条，上限 `100` 条）。
- **`get <id>`：** 查看单个 Save 的 ID、commit hash、描述、分叉次数与创建时间。
- **`ls-tree <checkpointId> [path]`：** 列出不可变快照中的完整目录树（不再受旧版 1000 条截断限制）。
- **`show <checkpointId> <path>`：** 输出快照中指定文件的内容；若资源以 URL 方式交付，则打印对应的访问链接。
- **`diff <checkpointId> [path]`：** 默认与父级 Save 对比，传入 `--base <checkpointId>` 可与指定 Save 对比；省略 `path` 输出变更摘要，传入 `path` 输出单文件 Diff。

## 不支持原地恢复：如何从 Save 继续

Save 是严格不可变的，Cohub **不支持原地恢复**（无法把已有 Space 的当前 `/workspace` 直接覆盖回滚到旧的 Save）。

请使用以下两种受支持的方式继续工作：

1. **从该 Save 分叉一个新 Space（需要完整状态时推荐）：**
   - **Web 端：** 在 Save 详情页点击 **新建 Space**（跳转到 `/spaces/new?checkpointId=<id>`）。
   - **CLI：**

```bash
cohub spaces create -n "my-fork" --checkpoint <checkpointId>
```

   分叉直接共享源存档的存储 manifest，无需跨仓库拷贝对象；在新 Space 中创建的第一次 Save 会自动延续原谱系链。

2. **向当前 Space 提取单个文件（局部取回）：**
   通过 `checkpoints show` 读取历史 Save 中的指定文件，再通过管道写入当前工作区：

```bash
cohub -s <space> spaces checkpoints show <checkpointId> src/config.ts \
  | cohub -s <space> spaces files write src/config.ts
```

## 边界与常见错误

- **不支持原地恢复：** 无法将现有 Space 原地回退到某个历史 Save；请使用 **新建 Space** / `cohub spaces create --checkpoint <id>` 分叉，或用 `checkpoints show` 单独读取所需文件。
- **并发存档报 HTTP 409（`save_checkpoint_lock_busy`）：** 同一 Space 同一时间仅允许一个 Save 运行。遇到 409 时等待当前存档任务结束后再发起下一次 Save。
- **某些文件未进入 Save：** `.git/`、`.cohub/system/`、`node_modules/`、常见构建产物（`dist/`、`build/`、`.next/`）、日志文件与系统元数据会自动排除。存档前可用 `cohub -s <space> spaces files diff` 或界面 **查看更改** 确认实际包含的文件。
- **存档完成但提示发布警告（`save_checkpoint_publish_warning`）：** 快照本身可用，但 Home Space 或 Mod 的配置发布未完成。修复配置文件错误后重新创建 Save 即可。
- **按 `latest` 分页浏览报 HTTP 409（`directory_changed`）：** 快照目录游标绑定在解析出的具体 checkpoint ID 上；若分页期间产生了新的 `latest` 存档，从第一页重新拉取即可。
- **高频存档带来的存储占用：** 当前存储引擎未启用孤立对象自动清理，建议在有意义的里程碑节点再创建 Save，而不是每次微小改动都存档。

## 下一步

- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 管理 `/workspace` 文件、运行命令与配置云端 Sandbox
- [Spaces](/zh/docs/workspace/spaces) —— 创建与分叉 Space、配置 Home Space 与管理 Space 设置
- [Chats](/zh/docs/workspace/chats) —— 在同一 Space 中与 Agent 协作
- [Apps](/zh/docs/create/apps) —— 从稳定的工作区状态发布文件、目录或端口
- [CLI](/zh/docs/developers/cli) —— 完整命令参考与目标 Space 解析规则
