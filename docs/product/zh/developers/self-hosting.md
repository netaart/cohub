---
title: 自部署
description: 自托管 Cohub 的服务架构、本地开发启动、Kubernetes 部署模板、OIDC 鉴权、存档对象存储与可选能力配置。
seoDescription: 自部署 Cohub 完整指南：涵盖服务架构、本地开发环境启动、Kubernetes 部署模板、Logto OIDC 鉴权、对象存储与存档历史、账单与通知等可选模块配置，以及 CLI 与 SDK 指向自托管实例的方法与常见排查。
---

这页面向在自有基础设施上运行 Cohub 的运维与开发者，涵盖服务架构、本地开发启动、Kubernetes 部署结构、OIDC 鉴权、S3 存档对象存储、可选模块（账单、通知、WebRTC、OpenTelemetry、工作区容量扫描），以及如何让 CLI 和 SDK 连接到自托管实例。

开源默认配置**不启用托管账单**。不配置账单与商业化模块，核心的 Space、对话、存档与 App 都能正常运行。

## 服务架构

完整生产环境由六个应用服务和五类基础设施依赖组成：

| 组件 | 职责 |
| --- | --- |
| **Web**（`apps/web`） | SvelteKit 前端，可部署在 Cloudflare Workers 或 Node |
| **API**（`apps/api`） | Hono HTTP API 服务 |
| **Worker**（`apps/worker`） | BullMQ 后台任务（通知投递、存档回填、工作区容量扫描、RTC 清理） |
| **Agent**（`apps/agent`） | Agent 控制服务 |
| **Sandbox**（`apps/sandbox`） | 运行在 Kubernetes 上的单 Space 沙箱运行时 |
| **Gateway**（`apps/gateway`） | 实时 WebSocket 服务与外部消息渠道桥接（Discord、Telegram、飞书、微信等） |

底层依赖：

- **PostgreSQL**：存储用户、Space、对话、存档元数据与用量表。
- **Redis**：用于发布订阅、缓存与 BullMQ 队列（`REDIS_URL` 与 `BULLMQ_REDIS_URL`）。
- **共享文件系统**：存放 Space 工作区（`SPACE_STORAGE_ROOT`）以及可重建的存档缓存仓库（`SPACE_SYSTEM_ROOT`、`CHECKPOINT_CACHE_ROOT`）。
- **S3 兼容对象存储**：保存 Turn 对象、聊天/Space 上传文件与存档历史。
- **OIDC 身份提供商**（Logto 或兼容服务）：负责用户登录与令牌签发。

## 本地开发快速启动

环境要求：**Node.js ≥ 24**、**pnpm ≥ 12**。

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
# 填写 DATABASE_URL、REDIS_URL、BULLMQ_REDIS_URL、APP_ENCRYPTION_KEY、WORKER_SECRET 及 OIDC 配置
pnpm dev
```

其他服务的环境变量模板位于 `apps/gateway/.env.example` 与 `apps/sandbox/.env.example`。

启动时 API 与 Worker 会校验核心环境变量，缺少任意一项会直接报错退出：

- **API 必填**：`REDIS_URL`、`BULLMQ_REDIS_URL`、`APP_ENCRYPTION_KEY`、`WORKER_SECRET`（正常运行还需配置 `DATABASE_URL`、`WEB_ORIGIN` 与 OIDC）。
- **Worker 必填**：`REDIS_URL`、`BULLMQ_REDIS_URL`、`DATABASE_URL`、`WORKER_SECRET`、`APP_ENCRYPTION_KEY`、`SPACE_STORAGE_ROOT`、`SPACE_SYSTEM_ROOT`、`CHECKPOINT_CACHE_ROOT`。
- **Gateway**：`apps/gateway` 的 `WORKER_SECRET` 必须与 API 的 `WORKER_SECRET` 一致，且 `API_BASE_URL` 能访问到 API。

## Kubernetes 部署模板与镜像

Kubernetes 模板位于 `deploy/`，按组件拆分目录（`agent`、`api`、`fs-api`、`gateway`、`preview`、`sls`、`storage`、`web`、`worker`），各组件内包含 `manifests/` 资源模板与环境目录。

常规部署步骤：

1. 在目标环境目录将 `values.example.yaml` 复制为 `values.yaml`，把镜像仓库与域名改为自有地址。
2. 将 `secrets.template.yaml` 复制为 `secrets.yaml` 并在本地填写密钥（真实 `values.yaml` 与 `secrets.yaml` 不提交到 Git）。
3. 如有数据库迁移脚本，先运行 `./run-migration.sh`。
4. 运行 `./deploy.sh` 渲染并发布清单。

### Sandbox 镜像拉取密钥

API 上的 `SANDBOX_IMAGE_PULL_SECRET` 决定 Sandbox Pod 使用哪个 Secret 拉取镜像：

- **未设置**：默认沿用 `gitea-registry`。
- **非空字符串**：使用 Sandbox 命名空间中对应的 Secret。
- **显式设为空（`SANDBOX_IMAGE_PULL_SECRET=`）或仅含空白**：不生成 `imagePullSecrets`，拉取公开镜像时应这样配置。

## 鉴权（OIDC / Logto）

官方默认指向 Cohub 托管的 Logto 租户。自部署需要同时覆盖 Web 构建时变量和 API / CLI 运行时变量：

```bash
# Web（构建时）
PUBLIC_LOGTO_ENDPOINT=https://auth.example.com/
PUBLIC_LOGTO_APP_ID=<your-logto-app-id>
PUBLIC_LOGTO_API_RESOURCE=https://api.example.com

# API（运行时）
LOGTO_ENDPOINT=https://auth.example.com
AUTH_RESOURCE=https://api.example.com

# CLI（运行时）
COHUB_AUTH_ISSUER=https://auth.example.com/oidc
COHUB_AUTH_RESOURCE=https://api.example.com
COHUB_AUTH_CLIENT_ID=<your-cli-client-id>
```

Web 的 `PUBLIC_LOGTO_API_RESOURCE`、API 的 `AUTH_RESOURCE` 与 CLI 的 `COHUB_AUTH_RESOURCE` 必须与 OIDC 签发访问令牌时使用的 API resource / audience 完全一致。

## 对象存储与存档历史

Cohub 使用 S3 兼容存储承担三类数据：

| 用途 | 环境变量 |
| --- | --- |
| **Turn 对象与模型调用归档** | `TURN_OBJECT_S3_ENDPOINT`、`TURN_OBJECT_S3_REGION`、`TURN_OBJECT_S3_BUCKET`、`TURN_OBJECT_S3_ACCESS_KEY_ID`、`TURN_OBJECT_S3_SECRET_ACCESS_KEY`（可选 `TURN_OBJECT_S3_PUBLIC_ENDPOINT`） |
| **用户与 Space 上传文件** | `USER_UPLOAD_S3_ENDPOINT`、`USER_UPLOAD_S3_REGION`、`USER_UPLOAD_S3_ACCESS_KEY_ID`、`USER_UPLOAD_S3_SECRET_ACCESS_KEY`、`CHAT_ATTACHMENT_S3_BUCKET`、`SPACE_UPLOAD_S3_BUCKET` |
| **存档历史（Checkpoints）** | `CHECKPOINT_ASSET_OSS_ENDPOINT`、`CHECKPOINT_ASSET_OSS_REGION`、`CHECKPOINT_ASSET_OSS_BUCKET`、`CHECKPOINT_ASSET_OSS_ACCESS_KEY_ID`、`CHECKPOINT_ASSET_OSS_SECRET_ACCESS_KEY`（未单独设置时回退到对应的 `TURN_OBJECT_S3_*`） |

存档以不可变、按内容寻址的 Git pack 与 manifest 写入对象存储（`checkpoint-packs/<spaceId>/`、`checkpoint-manifests/<commit>.json`、`checkpoint-covers/`、`checkpoint-assets/`）。Postgres 只保存存档记录与 commit hash，`SPACE_SYSTEM_ROOT` 下的本地仓库仅作可回源重建的读缓存，不需要额外搭建 Git 服务器。

需要将历史 Space 回填到对象存储时，可运行幂等的 `checkpoint.storage_backfill` 回填脚本：

```bash
tsx scripts/enqueue-checkpoint-storage-backfill.ts
tsx scripts/enqueue-checkpoint-storage-backfill.ts --space-id <space-id>
```

删除存档后遗留的孤立 pack 目前不会自动回收。

## 可选模块配置

### 账单（默认关闭）

不配置账单变量时，API 与 Worker 使用禁用态的账单实现，商业化功能保持关闭。

如需接入托管的 Talesofai Billing：

1. 在 `pnpm install` 前设置 `GITEA_NPM_TOKEN`，用于拉取私有包 `@talesofai-billing/sdk`。
2. 配置 `TALESOFAI_BILLING_BASE_URL`、`TALESOFAI_BILLING_BUSINESS_KEY` 与 `TALESOFAI_BILLING_ADMIN_API_KEY`（启用 Space 钱包与 Webhook 时再补 `TALESOFAI_BILLING_SPACE_WALLET_BUSINESS_KEY` 与 `TALESOFAI_BILLING_WEBHOOK_SECRET`）。

如果设置了账单环境变量但未安装 `@talesofai-billing/sdk`，API 与 Worker 会拒绝启动。

### 通知（邮件与推送）

按需在 API 与 Worker 中配置：

| 通道 | 环境变量 |
| --- | --- |
| **邮件** | `EMAIL_URL`（支持 `resend://`、`smtp://` 或 `log://`）、`EMAIL_FROM`、`PUBLIC_API_ORIGIN`（与 `APP_ENCRYPTION_KEY` 一起生成一键退订签名链接） |
| **Web Push** | `WEB_PUSH_VAPID_PUBLIC_KEY`、`WEB_PUSH_VAPID_PRIVATE_KEY`、`WEB_PUSH_VAPID_SUBJECT`（可用 `npx web-push generate-vapid-keys` 生成） |
| **Android / FCM** | `FCM_SERVICE_ACCOUNT`（原始 JSON 或 base64 编码的服务账号 JSON） |

### 屏幕共享与 App 房间 WebRTC

- **屏幕共享（Displays）**：默认通过公共 STUN 建立点对点 WebRTC 连接；网络受限时在 API 配置 Cloudflare Realtime TURN 密钥（`RTC_TURN_KEY_ID`、`RTC_TURN_KEY_API_TOKEN`）。
- **App 房间 RTC**：在 API 与 Worker 上同时配置 `RTC_SFU_APP_ID` 与 `RTC_SFU_APP_SECRET`，即可启用 Cloudflare Realtime SFU 数据通道与音视频轨道，Worker 会自动清理房主离开后的空闲会话。未配置时，`room.rtc()` 返回不可用，房间仍可通过 WebSocket 事件正常工作。

### OpenTelemetry 链路追踪

远程上报默认关闭。需要导出到自有 Collector 时设置：

```bash
# 优先使用 traces 专用端点
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://otel.example.com/v1/traces

# 或设置基础端点（Cohub 会自动拼接 /v1/traces）
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com

# 可选调优参数
OTEL_TRACE_SAMPLE_RATIO=0.1
OTEL_SDK_DISABLED=false
OTEL_CONSOLE_EXPORTER=false
```

### 工作区存储用量扫描

系统 Worker 使用 `pdu` 0.24.0 配合 GNU coreutils `timeout` 扫描云端工作区，并将结果写入 Postgres（`space_workspace_usage`）：

- 已停止的工作区会在停止或直写文件 2 分钟后扫描，未变更的不会重复扫描。
- 运行中的工作区在有沙箱活动后最快每 15 分钟重扫一次，无活动时每 2 小时扫描一次；已停止的工作区优先。
- 扫描失败按指数退避，最长间隔 7 天。
- 为限制 NAS 负载，全集群同时最多运行 **2 个扫描任务**，单个 `pdu` 最多 **8 线程**，超时上限 **40 分钟**。

`amd64` Worker 镜像已内置 `pdu`。其他架构需自行安装 `pdu` 0.24.0、确保 `PATH` 中有 GNU `timeout` 并设置 `WORKSPACE_USAGE_PDU_PATH`；否则 Worker 启动时会跳过容量扫描。

## 将 CLI 与 SDK 指向自托管实例

通过环境变量或参数覆盖 CLI 端点后登录：

```bash
export COHUB_BASE_URL=https://api.example.com
export COHUB_WS_URL=wss://gateway.example.com/ws
export COHUB_WEB_URL=https://cohub.example.com
export COHUB_AUTH_ISSUER=https://auth.example.com/oidc
export COHUB_AUTH_RESOURCE=https://api.example.com
export COHUB_AUTH_CLIENT_ID=<your-cli-client-id>

cohub auth login
cohub spaces ls
```

单次执行可用 `--base-url <url>` 覆盖 `COHUB_BASE_URL`（如 `cohub --base-url https://api.example.com spaces ls`）。

在 TypeScript SDK（`@neta-art/cohub`）中可直接传入端点，或在 Node.js 中设置 `COHUB_BASE_URL`、`COHUB_WS_URL`、`COHUB_WEB_URL`、`COHUB_VOICE_WS_URL`：

```ts
import { createCohubClient } from "@neta-art/cohub";

const client = createCohubClient({
  baseUrl: "https://api.example.com",
  webBaseUrl: "https://cohub.example.com",
  websocket: { url: "wss://gateway.example.com/ws" },
  getAccessToken: async () => token,
});
```

## 安全漏洞上报

请优先通过 GitHub Private Vulnerability Reporting 提交，或发送邮件至 `dev@talesof.ai` 并在主题前加 `[SECURITY]`（详见仓库根目录 `SECURITY.md`）。

## 边界与常见错误

- **云端沙箱依赖 Kubernetes**：完整生产环境需要 Kubernetes 调度每个 Space 的沙箱运行时。
- **模型适配器与密钥**：多模态生成和内置模型路由依赖已配置的模型适配器/密钥（或用户自带的 BYOK 密钥）。

| 现象或报错 | 原因与处理 |
| --- | --- |
| 启动报错 `Missing required env: ...` | API 或 Worker 缺少必填运行时变量（`REDIS_URL`、`BULLMQ_REDIS_URL`、`APP_ENCRYPTION_KEY`、`WORKER_SECRET`，或 Worker 的 `DATABASE_URL` 与存储目录）。补齐后重启。 |
| 配置账单变量后 API / Worker 拒绝启动 | 设置了 `TALESOFAI_BILLING_*`，但未安装私有包 `@talesofai-billing/sdk`。清空账单变量以保持关闭，或设置 `GITEA_NPM_TOKEN` 后重新安装。 |
| OIDC 登录后所有 API 请求返回 `401` | Web 的 `PUBLIC_LOGTO_API_RESOURCE`、API 的 `AUTH_RESOURCE` 或 CLI 的 `COHUB_AUTH_RESOURCE` 与令牌 audience 不一致。三处统一后重新构建 Web。 |
| Gateway 或内部任务鉴权失败 | API、Worker 与 Gateway 的 `WORKER_SECRET` 不一致。同步相同的共享密钥。 |
| Sandbox Pod 拉取公开镜像报 `ImagePullBackOff` | 未设置 `SANDBOX_IMAGE_PULL_SECRET` 时默认使用 `gitea-registry`。显式设置 `SANDBOX_IMAGE_PULL_SECRET=` 以省略 `imagePullSecrets`。 |
| 非 `amd64` 节点上工作区容量始终为空 | 缺少 `pdu` 0.24.0 或 GNU `timeout`。安装两者并设置 `WORKSPACE_USAGE_PDU_PATH`。 |
| 已发布 App 中 `room.rtc()` 返回不可用 | API 与 Worker 未同时配置 `RTC_SFU_APP_ID` 和 `RTC_SFU_APP_SECRET`。配置前房间仍通过 WebSocket 事件运行。 |
| 邮件摘要或退订链接未生效 | 检查 API 与 Worker 是否同时配置了 `EMAIL_URL`、`EMAIL_FROM`、`PUBLIC_API_ORIGIN` 与 `APP_ENCRYPTION_KEY`。 |

## 下一步

- [CLI](/zh/docs/developers/cli) — 端点覆盖、登录鉴权与完整命令参考
- [SDK](/zh/docs/developers/sdk) — 将自定义客户端连接到自托管 API 与 Gateway
- [Files 与 Sandbox](/zh/docs/workspace/files-and-sandbox) — 云端沙箱与工作区文件机制
- [Saves](/zh/docs/workspace/saves) — 基于 Git pack 与 manifest 的存档生命周期
- [屏幕与显示](/zh/docs/workspace/displays) — WebRTC 屏幕共享与 TURN 配置
- [收件箱与通知](/zh/docs/account/inbox-and-notifications) — 邮件、Web Push 与 FCM 投递规则
