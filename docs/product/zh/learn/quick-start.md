---
title: 快速开始
description: 通过 Web 或 CLI 创建 Space、运行 Agent Chat、检查文件、创建可分叉的 Save 存档并发布 App。
seoDescription: 从零走通 Cohub 的 Web 与 CLI 闭环：在 /spaces/new 或命令行创建 Space、通过 Chat 让 Agent 改动文件、创建用于查看 Diff 与分叉新 Space 的 Save 存档、按文件/目录/端口发布 App，并说明常见限制与报错。
---

本页带你走完一次完整的 Cohub 闭环：登录账号、创建 Space、用 Chat 让 Agent 改动工作区文件、创建 Save 存档，以及将产物发布为 App。

## 1. 登录账号

- **Web：** 打开 [cohub.live](https://cohub.live) 登录；已有 Space 的账号会回到最近的工作上下文。
- **CLI：** 通过 Logto 设备授权登录并确认当前会话：

```bash
cohub auth login
cohub auth whoami
```

## 2. 创建 Space

- **Web：** 打开 `/spaces/new`（**新建 Space**）。
  1. 填写必填项 **Name**；按需填写 **Slug**（1–80 位小写 ASCII 字母、数字、连字符或下划线，首尾须为字母或数字）和 **Description**。
  2. 在 **Bootstrap Source** 中保持默认的 **Blank**，或选择 **Git 仓库**（填写仓库地址、可选 ref 及一次性私有仓库访问令牌）或 **Save**（填入 Save UUID，从已有存档分叉出独立 Space）。
  3. 在支持本地运行时的桌面端，可在 **位置** 中选择 **云端** 或 **本设备** 并指定本地文件夹。[桌面客户端](/zh/download)无需终端即可接入本设备。
  4. 点击 **创建 Space**。Sandbox 准备与内容初始化会并行执行，页面随后直接进入新 Space。
- **CLI：**

```bash
cohub spaces create --name "demo-space" --json
cohub spaces ls
```

## 3. 开始一次 Chat

- **Web：** 进入 Space 后即可发起 Chat，按需切换模型，向 Agent 下达具体的文件任务（工作区位于 `/workspace`），例如：

```text
在 index.html 中创建一个最小静态页面，并说明文件结构。
```

- **CLI：** 使用顶层 `cohub prompt` 命令发送提示并等待回复：

```bash
cohub -s <space> prompt "在 index.html 中创建一个最小静态页面，并说明文件结构。" --wait
```

需要流式查看输出时改用 `--stream`，并可配合 `--timeout 10m` 限制等待时长。`-s <space>` 支持 Space ID、你拥有的 slug（如 `home`）或 `username/slug`。

## 4. 查看文件与待保存变更

- **Web：** 在对话旁直接查看文件树里生成或修改的文件，需要时上传参考素材，并预览 HTML 页面或运行中的端口。
- **CLI：** 列出工作区文件、读取内容，或查看相对上次存档的未保存变更（省略路径时默认指向 `/workspace`）：

```bash
cohub -s <space> spaces files ls
cohub -s <space> spaces files cat index.html
cohub -s <space> spaces files diff
```

## 5. 创建 Save（存档）

Save 是工作区的不可变快照（CLI 与 API 中对应 `checkpoint`）。

- **Web：**
  1. 点击 **新建存档** 进入 **保存工作区** 页面。
  2. 如需先核对改动，展开 **查看更改** 预览待保存 Diff。
  3. 填写可选的 **描述**（留空时列表会回退显示提交哈希），点击 **保存**。
  4. 提交后会跳转到存档任务页。完成后可在存档详情页查看文件统计与 Diff（通过 **对比目标** 对比父级或其他存档）、点击 **复制 ID**，或点击 **新建 Space** 跳转至 `/spaces/new?checkpointId=<id>`，从该存档分叉出一个独立 Space。
- **CLI：**

```bash
cohub -s <space> spaces checkpoints create "Initial static site"
cohub -s <space> spaces checkpoints ls
cohub -s <space> spaces checkpoints diff <checkpointId>
cohub spaces create --name "demo-fork" --checkpoint <checkpointId>
```

## 6. 发布 App

将 Space 中的可分享产物指定一个 App slug 发布为 App：

| 目标类型 | CLI 参数 | 适用场景 |
| --- | --- | --- |
| File | `--file <path>` | 单个 HTML 页面 |
| Directory | `--dir <path>` | 包含 `index.html` 与静态资源的目录 |
| Port | `--port <port>` | Sandbox 中正在监听的实时服务端口 |

- **Web：** 在 Space 中选择单个 HTML 文件、静态站点目录或运行中的端口，填写 App slug 并发布，随后打开生成的访问链接。
- **CLI：**

```bash
cohub -s <space> apps publish demo --file index.html --visibility public
cohub -s <space> apps publish site --dir dist --visibility public
cohub -s <space> apps publish app --port 5173 --visibility public
```

可通过 `--source workspace` 或 `--source local` 显式指定来源（默认根据 Runtime 自动判断）；`--visibility` 支持 `public` 或 `space`。

## 边界与常见报错

- **Save 不支持原地恢复当前 Space：** Save 仅用于查看文件、对比 Diff，以及通过 **新建 Space**（`/spaces/new?checkpointId=<id>`）或 `cohub spaces create --checkpoint <id>` 分叉出新的独立 Space，无法直接把当前 Space 原地回滚到某个历史 Save。
- **并发创建 Save 返回 HTTP 409（`Save in progress.`）：** 同一个 Space 一次只能执行一个存档任务；前一个存档任务未完成时再次提交会被拒绝，等待其结束后重试。
- **CLI 未指定目标 Space 时的回退规则：** 当未传 `-s <space>`、未设置 `COHUB_SPACE_ID` 且当前目录未绑定 Runtime 时，`prompt`、`completion`、`decision`、`generate`、`apps` 和 `public` 会默认回退到 `home` Space，而 `spaces files`、`spaces checkpoints`、`run` 等命令会因缺少目标报错。建议始终显式传入 `-s <space>`，避免误改 `home`。
- **Space Slug 校验规则：** `/spaces/new` 的 **Slug** 仅允许 1–80 位小写 ASCII 字母、数字、连字符和下划线，且首尾必须为字母或数字。
- **本地文件夹已关联其他 Space：** 在 **本设备** 模式选择文件夹时，若该目录关联的另一个 Space 正在运行，无法直接创建，需先打开已关联 Space 或更换目录；若关联 Space 未在运行，创建新 Space 会将该目录重新绑定到新 Space。
- **私有 Git 仓库令牌不落盘：** 在 `/spaces/new` 选择 **Git 仓库** 时填写的访问令牌仅用于初始化拉取，不会被保存。

## 下一步

- [Spaces](/zh/docs/workspace/spaces)
- [Chats](/zh/docs/workspace/chats)
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)
- [Saves](/zh/docs/workspace/saves)
- [Apps](/zh/docs/create/apps)
- [CLI](/zh/docs/developers/cli)
