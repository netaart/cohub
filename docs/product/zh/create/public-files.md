---
title: 公共文件
description: 使用 cohub public 将静态文件或目录上传到公开 CDN 直链，查看已托管文件列表、了解路径校验、覆盖缓存与上传配额限制，并区分公共文件与版本化 Apps 的适用场景。
seoDescription: 使用 cohub public 将本地文件或静态目录上传到公开 CDN 直链，按目标 Space 查看文件列表、获取访问地址、处理路径校验、软链接限制、覆盖与缓存策略及上传配额，并明确公共文件与版本化 Apps 的适用边界。
---

这页说明如何使用 `cohub public` 将本地文件或静态目录上传到公开 CDN 直链、列出已上传路径并获取访问地址，以及路径校验、软链接限制、覆盖与缓存策略、上传配额和它与版本化 [Apps](/zh/docs/create/apps) 的分工。

## 公共文件与已发布 Apps 的区别

`cohub public` 将静态文件上传到按 Space 隔离的对象存储前缀，并通过公开文件 CDN 提供免登录访问：

```text
https://public.cohub.live/p/<spaceId>/<path>
```

当你只需要静态文件的公开直链（例如下载包、成片媒体、素材图片、JSON 数据或纯静态交付物）时，用公共文件；当你需要带版本管理、访问权限或 Cohub 运行时能力的应用入口时，请使用 [Apps](/zh/docs/create/apps)。

| 能力 | 公共文件（`cohub public`） | 已发布 Apps（`cohub apps`） |
| --- | --- | --- |
| **URL 结构** | `<CDN_ORIGIN>/p/<spaceId>/<path>`（无需用户名或 Space Slug） | `/:username/:spaceSlug/w/:appSlug` |
| **访问权限** | 持有链接即可公开读取 | 支持 `public`（**持有链接的任何人**）或 `space`（**沿用 Space 权限**） |
| **版本管理与回滚** | 无版本历史，需 `--overwrite` 原地覆盖 | 不可变版本快照，支持历史版本与启停状态切换 |
| **App 运行时（`context()`、授权、商业化）** | 不支持 | 在 Cohub 托管的已发布 App 内可用 |
| **自定义域名与访问统计** | 不支持 | 支持（文件/目录类 App 可绑定自定义域名） |
| **实时端口与画板** | 仅静态文件 | 支持 `file`、`.board`、`directory` 与 Sandbox `port`（`3000`/`5173`） |

## 目标 Space 解析与权限要求

`cohub public` 按 CLI 标准顺序确定目标 Space：`-s <space>`（或 `--space <space>`）→ `COHUB_SPACE_ID` → 当前目录的 Local Runtime 绑定；三者均未设置时**自动回退到你的 Home Space**。

目标 Space 上所需的接口权限：

- `file.edit`：用于 `POST /api/spaces/:id/public/uploads`（`cohub public upload`）
- `file.view`：用于 `GET /api/spaces/:id/public`（`cohub public ls`）和 `GET /api/spaces/:id/public/url`（`cohub public url`）

## 上传、列出与获取直链

`cohub public` 提供三个子命令：`upload`、`ls` 和 `url`。

```bash
# 上传单个文件（省略目标路径时默认使用原文件名）
cohub -s <space-id> public upload ./report.pdf

# 上传到指定路径，或以 "/" 结尾自动拼接原文件名
cohub -s <space-id> public upload ./poster.png assets/2026/poster-v1.png
cohub -s <space-id> public upload ./poster.png assets/2026/

# 上传整个静态目录（存在 index.html 时会将其留到最后上传）
cohub -s <space-id> public upload ./dist demo

# 覆盖目标路径上已有的文件
cohub -s <space-id> public upload ./dist demo --overwrite

# 列出 Space 公共根目录或指定前缀下的文件
cohub -s <space-id> public ls
cohub -s <space-id> public ls demo --recursive --json

# 输出某个公共路径对应的完整访问 URL
cohub -s <space-id> public url demo/index.html
```

### 上传行为（`cohub public upload <source> [destination]`）

- **目标路径规则：**
  - 单文件：省略 `[destination]` 时取原文件名；`[destination]` 以 `/` 结尾时在其后拼接原文件名；其余情况直接作为完整公共路径。上传完成后输出该文件的公开 URL。
  - 目录：省略 `[destination]` 时取目录名。CLI 会递归收集目录下所有普通文件，最多以 4 路并发通过预签名 `PUT` 上传到 `<destination>/` 下。
- **入口页最后上传：** 当目录中包含 `<destination>/index.html` 时，`cohub public upload` 会先上传其余全部静态资源，最后再上传 `index.html`，避免访客提前打开入口页时加载不到依赖资源，并在结束时直接输出 `index.html` 的公开链接。若目录不含 `index.html`，则输出上传文件数与 `URL prefix: ...`。
- **MIME 类型与媒体元信息：** 根据文件扩展名推断 `Content-Type`（未知扩展名回退为 `application/octet-stream`），文本类 MIME 自动附加 `; charset=utf-8`。对于本地 `image/*` 和 `video/*` 文件，CLI 会读取宽高（及视频时长）并写入对象元数据（`x-amz-meta-*`），便于通过 `HEAD` 请求获取预览尺寸信息。
- **JSON 输出：** 传 `--json` 会返回 `{ destination, urlPrefix, files: [{ path, size, mimeType }] }`。

### 列出文件与获取 URL（`cohub public ls`、`cohub public url`）

- **`cohub public ls [path]`：** 列出 `[path]`（省略时为公共根目录）下的直接子项，目录排在前面并带 `/` 后缀，文件按名称排序。加 `-r` / `--recursive` 可递归列出全部嵌套文件。CLI 会自动翻页拉全列表（每页 `limit: 1000`；HTTP API 默认 200、上限 1,000）。
- **`cohub public url <path>`：** 规范化 `<path>` 并输出完整公开 URL。该命令仅根据路径计算地址，不会检查对象存储中是否已存在该文件。
- **SDK 接口：** 在 `@neta-art/cohub` 中可通过 `client.space(spaceId).publicFiles` 调用 `createUpload()`、`list()` 和 `url()`。

## 路径校验、软链接、缓存与目录链接

- **路径校验规则：** 反斜杠（`\`）会转为 `/`，开头的 `./` 与末尾的 `/` 会被剥离。以下路径会被拒绝：空路径（`upload` 和 `url`）、以 `/` 开头的绝对路径、包含控制字符（`0x00–0x1f`、`0x7f–0x9f`）、包含空段（`//`）或 `.`/`..` 段、任意单段超过 **255 字符**，或整条路径超过 **4,096 字符**。
- **禁止软链接：** CLI 会对 `<source>` 及目录内的每一项执行 `lstat()` 检查，遇到符号链接立即报错 `Symlinks are not supported`。目录中的非普通文件（如管道、套接字）会被跳过；不含任何普通文件的空目录会报错 `Directory contains no files`。
- **覆盖保护与缓存头：** 默认上传禁止覆盖同名对象（OSS 携带 `x-oss-forbid-overwrite: true`，S3 携带 `if-none-match: *`），目标已存在时会返回 HTTP `409` 或 `412`，必须显式传 `--overwrite` 才会替换。所有公共文件写入时统一设置响应头 `Cache-Control: public, max-age=300, stale-while-revalidate=3600`（5 分钟新鲜期加最长 1 小时 stale-while-revalidate）。使用 `--overwrite` 原地覆盖后，浏览器或上游 CDN 缓存仍可能在过期前返回旧版本；需要立即生效时，请改用新的带版本号文件名或路径上传。
- **分享具体文件路径而非裸目录：** 公共文件按单个对象键存储（`p/<spaceId>/<path>`），`ls --json` 中目录项的 `publicUrl` 为 `null`。对外分享静态目录时，请给出明确的文件链接（例如 `.../demo/index.html`）。

## 边界与常见报错

- **未加 `--overwrite` 遇到同名路径：** 上传会中止并报错 `<path> already exists. Use --overwrite.`（HTTP `409` / `412`）。
- **无删除子命令：** `cohub public` 仅提供 `upload`、`ls`、`url` 三个命令。已上传链接对所有知晓地址的人公开可读，切勿上传密钥或私密文件。
- **单文件与单批次上限：**
  - 单文件最大：**2 GiB**
  - 单次上传批次总大小上限：**2 GiB**
  - 单次上传批次文件数上限：**2,000 个**
  - 上传计划 JSON 请求体上限：**6 MiB**（超出返回 HTTP `413`）
  - 预签名 `PUT` 上传链接有效期：**1 小时**
- **单用户上传速率配额（HTTP 429）：** Space 文件、公共文件、对话/App 附件与网关附件共用同一套每用户固定窗口配额：**每小时最多 5,000 个文件、总计 10 GiB**。超出时返回 HTTP `429` 及 `Retry-After` 响应头。
- **路径与源文件错误：** 本地路径不存在报 `Source not found`；包含软链接报 `Symlinks are not supported`；空目录报 `Directory contains no files`；非法路径报 `Invalid public path`。
- **`cohub public url` 不校验文件是否存在：** 只要路径格式合法就会返回拼接后的 URL，即使尚未上传过对应文件。
- **存储未配置（HTTP 503）：** 自部署环境若未配置对象存储或 `PUBLIC_ASSET_CDN_BASE_URL`，公共文件接口会返回 HTTP `503`。

## 下一步

- [Apps](/zh/docs/create/apps) — 将 HTML、画板、静态目录或 Sandbox 端口发布为带版本管理、权限控制与自定义域名的 App
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 在上传或发布前，先在 `/workspace` 中整理私有工作区文件
- [模型与多模态生成](/zh/docs/create/media-and-models) — 生成图片、视频、音频和 3D 资产，或将公开文件直链作为多模态生成输入
- [CLI](/zh/docs/developers/cli) — 完整 `cohub` 命令行安装、登录认证、目标 Space 规则与 JSON 输出约定
