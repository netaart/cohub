---
title: Apps
description: 把 Space 中的文件、目录或端口发布为可分享的 Cohub App，支持版本与权限。
seoDescription: 公开 App 可以是 Space 里的单个 HTML 文件、一个静态目录，或一个运行中的端口。目录必须带 index.html，文件大小与数量各有上限；发布时可设置版本与权限，也可绑定自定义域名，每条域名绑定在生效时一次性收 5 美元。
---

App 是从 Space 发布出来的可分享表面。

当某样东西应被直接打开时使用 Apps：静态页、小站点、demo 应用，或可请求 Cohub 权限的运行时。

## App 是什么

App 属于一个 Space，并记录：

| 字段 | 含义 |
| --- | --- |
| Slug | URL 中的公开名 |
| Status | `published` 或 `disabled` |
| Target type | `file`、`directory` 或 `port` |
| Target ref | 路径或端口号 |
| App scopes | 发布时直接授予 App 的权限 |

公开 URL 形态：

```text
/:username/:spaceSlug/w/:appSlug
```

## 选择目标

| 目标 | 最适合 | 说明 |
| --- | --- | --- |
| File | 单个 HTML 文档 | 路径以 `.html` / `.htm` 结尾；大小 1 byte – 1 GiB |
| Directory | 静态站点 | 必须包含 `index.html`，1–1000 个文件，总计 ≤ 1 GiB |
| Port | Sandbox 中的 live app | 进程须监听受支持的公开端口 |

选择能匹配输出的最简单目标。

## 从 UI 发布

1. 在 Space 中准备文件、目录或运行中的端口
2. 打开其预览
3. 点击 **Publish**
4. 设置 App slug
5. 在 **App can** 下选择直接授予 App 的 scope
6. 发布并打开公开 URL

App 也会出现在 Space 侧栏的 Apps 下。

## 管理 App

在 App 管理页你可以：

- 在 workspace 中预览 App，与管理页并排查看
- 在新标签页打开公开页
- 编辑 slug、目标、状态与权限
- 从当前目标发布新版本
- 禁用或删除 App
- 复制 App id 供 CLI / SDK 使用

预览标签以 App id 为键，可通过 `?window=app:<appId>` 深链，并与文件、Board、
port 预览共用 workspace 的标签预算。Space 中的 Agent 可以在发起对话的标签页
打开同一预览，并调用 App 暴露的方法：

```bash
cohub desktop open <app> --call selection.get
cohub desktop open <app> --call board.focus --data '{"nodeId":"n1"}'
```

重要行为：

- 编辑目标只影响**下一次**版本来源
- 公开页在你 publish / 更新版本后变化
- 禁用会让 App 从公开 by-slug 访问中消失

## 版本

App 是所选目标的版本化快照。

这意味着你可以在 Space 中持续迭代，再在输出就绪时有意发布。把 version publish 当发布动作，而不是自动保存。

## Board App

发布 `.board` 文件会得到一个 Board App。访客打开就能直接玩：拖动未锁定的物体、在空白处拖动来平移，脚本可以接收全部点击和拖动；点 ✏️ 可以展开完整的编辑工具。改动只保存在访客自己的设备上，并按 App 版本分开存放：发布新版本后从新版本重新开始，点 **重置** 回到原版。作者用 `locked` 锁定不希望被拖动的物体。登录的访客能看到同一版本其他人的光标、点击和表情，以及脚本用 `broadcast()` 共享的特效；同一账号在其他设备上打开也算另一位访客，可以自己和自己对玩。

## 权限

App 的有效权限是发布者授予的 app scopes 与访客授权的并集。完整模型、scope 清单和 API → scope 对照表见
[App 开发](/zh/docs/developers/apps#权限)——在那儿决定 scope，在这里发布时设置。

如果 App 只是静态 HTML，几乎不需要 scope。

## Runtime 说明

`context()`、访客授权和 commerce API 只在 Cohub 托管的**已发布** App runtime 中工作。

它们不会在原始静态资源 URL 或随意本地预览壳中生效。开发这些能力时，请对着已发布 App。

## 从 CLI 发布

`apps publish` 默认根据 runtime 自动判断来源：本地 CLI 使用本地文件系统路径，Cohub
Sandbox 使用 Space 工作区路径。也可以用 `--source workspace` 或 `--source local`
显式覆盖。

```bash
cohub -s <spaceId> apps publish demo --file ./dist/index.html
cohub -s <spaceId> apps publish site --dir ./dist
cohub -s <spaceId> apps publish site --source workspace --dir dist
cohub -s <spaceId> apps publish app --port 5173
```

常用后续：

```bash
cohub -s <spaceId> apps ls --json
cohub apps get <appId|url|username/space/app> --json
cohub apps stats <appId|url|username/space/app>
cohub apps like <appId|url|username/space/app>
cohub apps download <appId|url|username/space/app> --output <path>
cohub apps publish-version <appId>
```

`apps download` 直接从 CDN 恢复新发布的文件或目录产物，并校验 checksum。带有配套资源的 HTML 文件会恢复为目录 bundle。Board 和 port App 不支持下载。

`apps like` 和 `apps unlike` 设置你的点赞；`apps get` 显示公开的点赞总数。

## 推广链接

推广链接为每个渠道提供不可变 URL 与分渠道统计：

```bash
cohub apps promotions create <app> --name "Launch video A" --provider meta \
  --utm-source instagram --utm-medium paid_social --utm-campaign launch_2026
cohub apps promotions list <app>
cohub apps promotions stats <app> <promotion-id>
```

`generic`（默认）只在本地记录落地与就绪事件，不加载第三方代码。`meta` 会额
外把 App ready、首次注册、购买确认与进入结账事件发送给部署侧配置的 Meta
Pixel 与 Conversions API。归因按 App 存入本地存储 30 天，登录与结账跳转都能
保留；Cohub 不保留访客级推广记录。

## 自定义域名

已公开发布的文件、目录或端口 App 可以绑定你自己的域名，例如
`app.example.com`。每条绑定在域名生效时**一次性扣费 $5**（Space 钱包余额足够
则由 Space 支付，否则由添加域名的人支付）。移除域名不退款。

1. 在 App 管理页的 **自定义域名** 中添加域名
   （或执行 `cohub apps domains add <app> app.example.com --yes`）
2. 在你的 DNS 服务商添加页面上显示的两条记录：

| 类型 | 名称 | 值 | 读取方 |
| --- | --- | --- | --- |
| CNAME | `app.example.com` | `cname.cohub.live` | Cloudflare，用于路由和签发证书 |
| TXT | `_cohub-challenge.app.example.com` | `cohub-verify=<token>` | 仅 Cohub，用于证明域名属于这个 App |

3. Cohub 会自动检查 DNS；证书签发后域名变为 **已生效**，通常只需几分钟。之后
   可以删除 TXT 记录。

```bash
cohub apps domains ls <app>
cohub apps domains check <app> app.example.com
cohub apps domains rm <app> app.example.com --yes
```

注意：

- 请使用子域名；根域名只有在 DNS 服务商支持 CNAME 拉平时可用
- 如果域名设置了 CAA 记录，需要允许 Let's Encrypt 和 Google Trust Services
- 子域名上的代码可以写入父域名的 Cookie；只在信任该 App 的站点下绑定子域名，
  父站点的登录 Cookie 应使用 `__Host-` 前缀
- 端口 App 拿不到访客 IP；生成绝对 URL 和 OAuth 回调时请使用自定义域名，
  不要依赖请求里的转发主机头
- 域名连续 72 小时不再指向 `cname.cohub.live` 会被释放。**重新检查** 会重新
  发起验证；失败的域名会得到新的 TXT token

## 常见问题

| 现象 | 检查项 |
| --- | --- |
| 无法生成公开链接 | 所有者有 username，且 Space 有 slug |
| File App 发布失败 | 目标在 1 byte – 1 GiB；Board 文件有效且引用 ≤1000 个资源、≤1 GiB |
| Directory App 发布失败 | 包含 `index.html`，1–1000 个文件，总计 ≤1 GiB |
| App 能打开但 Cohub API 失败 | 必须运行在已发布 App runtime 内；检查 `appScopes` 与 `context().permissions` |
| 授权被拒绝 | 访客本身必须已在目标 Space 持有全部所请求的权限 |
| 账户数据返回 403 | 对应的 `user.*` scope 需要单独授权 |

## 实用建议

- 广泛分享 URL 前先稳定路径
- 重大发布里程碑前先 Save
- 使用清晰 slug：`pitch`、`v1`、`docs-demo`
- 只需下线时优先 disable，而不是 delete
- 对 SDK 驱动的 App，刻意选择 scopes — 最小权限优先

## 相关

- [App 开发](/zh/docs/developers/apps)
- [快速开始](/zh/docs/learn/quick-start)
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox)
- [SDK](/zh/docs/developers/sdk)
- [AI 做的网页一键发布](/zh/use-cases/publish-app-from-ai-sandbox) —— 从沙盒里跑着的应用到公开链接
