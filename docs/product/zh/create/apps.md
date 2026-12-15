---
title: Apps
description: 将 Space 中的 HTML 文件、.board 画板、独立文件、静态站点目录或 Sandbox 端口发布为带版本、权限、推广链接与自定义域名的 Cohub App。
seoDescription: 将 Cohub Space 中的 HTML 文件、.board 画板、静态站点目录或 Sandbox 端口发布为带版本、权限与可见性控制的 App，支持通过 UI 或 CLI 管理、生成推广链接并绑定自定义域名（生效时一次性扣费 5 美元）。
---

本页说明如何将 Space 里的文件、`.board` 画板、静态站点目录或运行中的 Sandbox 端口发布为带版本的 Cohub App，如何配置可见性与权限、生成推广链接，以及如何绑定自定义域名。

## App 是什么

App 是从 Space 发布出来的版本化访问入口。每个 App 归属于一个 Space，并记录以下属性：

| 字段 | 含义 |
| --- | --- |
| **Slug（App 别名）** | 出现在公开 URL 中的标识（小写字母、数字、`-`、`_`，最长 80 字符） |
| **状态（Status）** | `published`（已发布）或 `disabled`（已停用） |
| **可见范围（Visibility）** | `public`（知道链接的人）或 `space`（**使用 Space 访问权限**） |
| **目标类型（Target type）** | `file`、`directory` 或 `port` |
| **目标引用（Target ref）** | 工作区路径（或本地上传路径）或 Sandbox 端口号 |
| **App scopes** | 发布时直接授予 App 运行时的 Space 权限 |

公开 URL 形态：

```text
/:username/:spaceSlug/w/:appSlug
```

生成公开 URL 的前提是：Space 所有者已设置 **username（用户名）**，且该 Space 已设置 **slug（Space 别名）**。若任一项缺失，网页端发布弹窗会先提示补全。

## 选择发布目标

App 底层对应三种目标类型（`file`、`directory`、`port`），覆盖四种主要发布形态以及任意单文件：

| 发布形态 | 目标类型 | 适用场景 | 限制与要求 |
| --- | --- | --- | --- |
| **HTML 文件** | `file` | 单个 HTML 文档（`.html` / `.htm`） | 1 byte – 1 GiB；最多打包 8 个同目录图标/图片资源（单个 ≤ 2 MiB，总计 ≤ 1 GiB） |
| **Board 画板** | `file` | 可交互的 `.board` 文件（Board App） | 有效的 `.board` 文件；引用资源 ≤ 1,000 个，总计 ≤ 1 GiB；脚本模块单个 ≤ 2 MB |
| **静态目录** | `directory` | 多文件静态站点 | 必须包含 `index.html`；1–1,000 个文件；总计 1 byte – 1 GiB；不支持符号链接 |
| **Sandbox 端口** | `port` | 运行在 Space Sandbox 中的动态服务 | 进程必须监听受支持的公开 Sandbox 端口：`3000` 或 `5173` |
| **其他单文件** | `file` | 除 HTML 和 `.board` 外的任意单文件 | 1 byte – 1 GiB；不支持符号链接 |

按实际产物选择最简单的一种目标即可。

## 在网页端发布

1. 在 Space 中准备好 `.html`/`.htm` 文件、`.board` 文件、独立文件、静态目录，或在 Sandbox 中启动监听 `3000` / `5173` 端口的服务。
2. 打开对应预览，点击 **Publish**。
3. 确认 **Space 别名**（若未设置）并填写 **App 别名**。
4. 选择可见范围：完全公开（`public`）或 **使用 Space 访问权限**（`space`，访客需具备该 Space 的访问权限）。
5. 在 **应用可以** 下勾选直接授予 App 运行时的权限。纯静态 HTML 若不调用 Cohub SDK，保持不勾选即可。
6. 如需移除公开页底部栏，可勾选 **隐藏 Cohub 栏**（Pro 和 Max 订阅包含）。
7. 发布并打开生成的公开 URL。

发布完成后，App 会出现在 Space 侧栏的 **Apps** → **已发布** 列表中。

## 管理 App 与版本

App 是所选目标的版本化快照。请把发布新版本当作一次主动的发版操作，而非自动保存：

- 修改目标路径或端口，只影响**下一次**发布的版本来源。
- 公开页面只有在你主动发布新版本后才会更新。
- 将状态切换为 `disabled` 会让公开 URL 停止对外访问，但保留 App 记录与历史版本。

在 Space 的 App 管理页中，你可以：

- 在工作区内与管理页并排预览 App（可通过 `?window=app:<appId>` 深链），或点击 **新建标签页** 打开公开地址。
- 复制 App ID 或公开地址。
- **编辑** slug、目标类型与引用、状态（`published` / `disabled`）、可见范围（`public` / `space`）、**隐藏 Cohub 栏** 以及 **应用可以** 权限。
- 基于当前目标发布新版本，并查看版本历史。
- 停用或删除 App（Space 编辑者/所有者可删除任意 App；其他具备发布权限的成员可删除自己发布的 App）。

### 从 Agent 或桌面端 CLI 打开 App

工作区内的 App 预览标签页与文件、Board、端口预览共用标签页配额。Space 中的 Agent 可以把 App 打开到发起当前对话的桌面端，并调用 App 通过 `client.app.surface.handle()` 注册的方法：

```bash
cohub desktop open <app> --call selection.get
cohub desktop open <app> --call board.focus --data '{"nodeId":"n1"}'
```

可通过 `--as window`（默认）或 `--as overlay` 指定窗口或覆盖层形态。若发起对话的桌面端在 10 秒内无响应，命令会直接返回 `no_active_client`。App 需要等人操作时加 `--reply`：Agent 的命令立即返回，结果作为一条后续消息回到 Chat；`cohub desktop get <commandId>` 可随时查看结果。

## Board App

发布 `.board` 文件会生成一个 Board App（画板元素、动画与脚本编辑见 [画板](/zh/docs/create/boards)）：

- 访客打开即可直接交互：拖动未锁定的元素移动位置，在空白处拖动平移画布，脚本可响应全部点击与拖动；点击 `✏️` 可展开完整编辑工具。
- 访客的改动仅保存在访客本地设备，且按 App 版本隔离。发布新版本后访客会从新版本重新开始；点击 **重置** 可恢复到已发布的原版。
- 不希望被访客拖动的元素，请在画板中设为 `locked`。
- 登录同一版本的访客能实时看到彼此的光标、点击、表情，以及脚本通过 `broadcast()` 广播的效果；同一账号在另一台设备上打开也会视为另一位访客。

Board App 不支持通过 `cohub apps download` 下载，也不支持绑定自定义域名。

## 权限与运行时

App 的有效权限是发布者授予的 App scopes（**应用可以** / `--app-scope`）与访客授权的并集。可授予运行时的 scope 包括：`space.view`、`session.view`、`file.view`、`file.edit`、`taskrun.view`、`session.prompt.readonly`、`session.prompt.fullaccess` 和 `command.execute`。

完整的权限模型、访客授权机制与 API 权限对照表见 [App 开发](/zh/docs/developers/apps#权限)——在开发阶段确定所需权限，发布时在此勾选。

`context()`、访客授权和商业化 API 只在 Cohub 托管的**已发布** App 运行时中生效，无法在原始静态资源链接或未托管的本地预览中运行。

## 使用 CLI 发布与管理

`cohub apps publish` 默认按运行环境自动判断 `--source`：在本地终端运行会从本地文件系统上传（`local`），在 Cohub Sandbox 内运行则直接读取 Space 工作区路径（`workspace`）。也可以通过 `--source workspace` 或 `--source local` 显式覆盖（`--source` 仅适用于 `--file` 和 `--dir`，不适用于 `--port`）。

```bash
cohub -s <space> apps publish demo --file ./dist/index.html
cohub -s <space> apps publish canvas --file ./scene.board
cohub -s <space> apps publish site --dir ./dist
cohub -s <space> apps publish site --source workspace --dir dist
cohub -s <space> apps publish app --port 5173
```

常用管理与查询命令（其中 `<app>` 均支持传入 `<appId|url|username/space/app>`）：

```bash
cohub -s <space> apps ls --json
cohub apps get <appId|url|username/space/app> --json
cohub apps stats <appId|url|username/space/app>
cohub apps like <appId|url|username/space/app>
cohub apps unlike <appId|url|username/space/app>
cohub apps download <appId|url|username/space/app> --output <path>
cohub apps versions <appId>
cohub apps update <appId> --visibility space
cohub apps publish-version <appId>
cohub apps resolve <appSlug> --owner <username> --space-slug <spaceSlug>
cohub apps rm <appId> --yes
```

- `apps download` 直接从 CDN 恢复已发布的文件或目录产物，并校验 SHA-256。带有同目录配套资源的 HTML 文件会恢复为目录包。Board App 与端口 App 不支持下载。
- `apps like` 与 `apps unlike` 用于点赞或取消点赞；`apps get` 会返回公开点赞总数。
- `apps stats` 除浏览量外，还汇总近 30 天通过该 App 产生的 AI 用量（Chat、补全、生成等）：请求数、用户数、token 与官方成本，并按版本、方式和模型类别拆分。只显示汇总，不包含具体用户或其实际扣费。
- 在 `apps publish` 或 `apps update` 中可使用 `--hide-cohub-bar` / `--show-cohub-bar` 控制页脚栏显示（Pro 和 Max 订阅包含）。

## 推广链接

推广链接会为已发布（`published`）的 App 生成不可变的投放 URL，并按链接汇总统计。Space 编辑者可在 App 管理页的 **推广** 区块或通过 CLI 管理：

```bash
cohub apps promotions create <app> --name "Launch video A" --provider meta \
  --utm-source instagram --utm-medium paid_social --utm-campaign launch_2026
cohub apps promotions list <app>
cohub apps promotions stats <app> <promotionId>
```

- `generic`（默认）仅记录落地与就绪等本地统计，不加载任何第三方脚本。
- `meta` 会额外将 App 就绪、首次注册、进入结账与购买确认事件发送至部署侧配置的 Meta Pixel 与 Conversions API。
- 归因按 App 存放在浏览器 `localStorage` 中 30 天，登录与结账跳转均可保留；Cohub 不保存访客级推广记录。

## 自定义域名

已公开发布（`status = published` 且 `visibility = public`）的 HTML 文件、静态目录或端口 App 可绑定自有域名（如 `app.example.com`）。每个 App 同时只能绑定一个自定义域名（需先移除当前域名再添加新域名）。

### 计费规则

- 每条域名绑定在首次变为 **已生效**（`active`）时**一次性扣费 $5**。
- 扣费优先使用 [Space 钱包](/zh/docs/account/billing-and-wallet)：若 Space 钱包余额足够覆盖 $5，则整笔由 Space 支付；否则整笔由发起绑定的用户支付，不拆分付款。
- 添加域名与签发证书前都会预检余额。若 DNS 验证或证书签发未完成，不会扣费。
- 同一条绑定从 **失败** 重新检查或从 DNS 异常恢复不会重复扣费。移除域名不退款；移除后重新添加或迁移到另一个 App 属于新绑定，会重新扣费。

### 绑定步骤

1. 打开 App 管理页，在 **自定义域名** 区块输入域名（例如 `app.example.com`）并点击 **添加 · $5**，或运行：

```bash
cohub apps domains add <app> app.example.com --yes
```

   （`--yes` 用于确认一次性 $5 费用，在非交互终端下必填。）

2. 在你的 DNS 服务商添加页面或 CLI 显示的两条记录：

| 类型 | 名称 | 值 | 读取方 |
| --- | --- | --- | --- |
| `CNAME` | `app.example.com` | `cname.cohub.live` | Cloudflare，用于路由流量与签发 TLS 证书 |
| `TXT` | `_cohub-challenge.app.example.com` | `cohub-verify=<token>` | 仅 Cohub，用于验证域名归属 |

3. Cohub 会自动检查 DNS。证书签发完成后状态变为 **已生效**（通常只需几分钟），此后即可删除 TXT 记录。

常用域名管理 CLI：

```bash
cohub apps domains list <app>
cohub apps domains check <app> app.example.com
cohub apps domains rm <app> app.example.com --yes
```

### 域名约束与安全说明

- 建议使用子域名（如 `app.example.com`）。根域名仅在 DNS 服务商支持 CNAME 拉平时可用；不支持泛域名（`*.example.com`）与 Cohub 保留域名。
- 如果域名配置了 `CAA` 记录，请允许 Let's Encrypt 与 Google Trust Services。
- 子域名下的页面代码可以写入父域名 Cookie；仅在信任该 App 的主站下绑定子域名，父站点的登录 Cookie 应使用 `__Host-` 前缀。
- 经自定义域名代理的端口 App 无法获取访客真实 IP；生成绝对 URL 与 OAuth 回调地址时请使用自定义域名，不要依赖请求里的转发主机头。
- TXT 验证有效期为 **7 天**（超时报 `verification_expired`）。点击 **重新检查**（或运行 `cohub apps domains check`）会生成新 token 并重新验证。
- 已生效的域名若连续 **72 小时** 不再指向 `cname.cohub.live`，会被自动释放。

## 边界与常见错误

| 现象或错误 | 原因与处理方式 |
| --- | --- |
| 无法生成公开链接（`apps require an owner username and a space slug`） | Space 所有者必须先设置用户名，且 Space 必须设置别名。 |
| 文件或目录发布失败（`file_too_large`、`directory_too_many_files`、`symlink_not_supported`） | 单文件须为 1 byte – 1 GiB；目录须含 `index.html`、1–1,000 个文件且总计 ≤ 1 GiB；Board App 引用资源须 ≤ 1,000 个、总计 ≤ 1 GiB、单脚本 ≤ 2 MB；不支持符号链接。 |
| 端口发布失败（`port is invalid`） | 仅支持公开 Sandbox 端口 `3000` 和 `5173`。 |
| 自定义域名返回 `app_not_eligible` | 仅 `published` 且 `public` 的 HTML 文件、静态目录或端口 App 支持自定义域名；`space` 可见性、Board App 与非 HTML 单文件不支持。 |
| 自定义域名返回 `app_domain_exists` 或 `domain_in_use` | 每个 App 仅允许绑定一条域名（需先移除旧域名）；若要从其他 App 迁移，需先删除原 App 对应的 TXT 记录。 |
| 自定义域名返回 `insufficient_balance` | 确保 Space 钱包或个人余额不少于 $5，充值后点击 **重新检查** 或重新执行 `apps domains add`。 |
| 自定义域名显示 `verification_expired` 或 `dns_moved` | TXT 记录需在 7 天内验证通过（重新检查可获取新 token）；已生效域名的 CNAME 若离开 `cname.cohub.live` 超过 72 小时会被释放。 |
| App 可以打开，但 Cohub SDK 调用返回 `403` 或失败 | 确认运行在 Cohub 托管的已发布运行时内；检查 `appScopes` 与 `context().permissions`；确认访客自身持有目标 Space 的对应权限；账户类 `user.*` scope 需单独授权。 |
| `cohub apps download` 无法下载 | 仅已发布的文件与目录 App 可下载，Board App 与端口 App 不支持下载。 |
| `cohub desktop open` 返回 `no_active_client` | 发起对话的桌面端在 10 秒内未响应（已关闭、休眠或离线）。 |

## 下一步

- [App 开发](/zh/docs/developers/apps) —— SDK 运行时 API、权限 scope、实时房间与商业化能力
- [画板](/zh/docs/create/boards) —— 编辑 `.board` 画板、动画、脚本与导出
- [公共文件](/zh/docs/create/public-files) —— 无需发布 App 直接托管静态资源 CDN 链接
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) —— 准备 workspace 文件并启动 Sandbox 端口
- [Saves](/zh/docs/workspace/saves) —— 在重要发布前保存不可变工作区快照
- [CLI](/zh/docs/developers/cli) —— 完整命令行参考
- [SDK](/zh/docs/developers/sdk) —— 以代码方式管理 App
