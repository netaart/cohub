# Prod 环境部署

## 目录结构

```
prod/
├── values.yaml        # Prod 环境配置（可提交 git）
├── secrets.yaml       # 敏感配置（不提交 git）
├── secrets.template.yaml
├── rbac.yaml          # Prod 环境 RBAC 配置
├── networkpolicy.yaml # Sessions namespace 出网策略（屏蔽实例元数据）
├── deploy.sh          # 部署脚本
├── run-migration.sh   # 数据库迁移脚本
└── undeploy.sh        # 卸载脚本
```

## 部署步骤

### 1. 配置 secrets.yaml

复制并填写敏感配置：

```bash
cp secrets.template.yaml secrets.yaml
# 编辑 secrets.yaml，填入真实值
vim secrets.yaml
```

需要填写的字段：
- `DATABASE_URL` - 数据库连接地址
- `REDIS_URL` - Redis 连接地址
- `GENERATION_API_KEY` - Generation SDK API key used by the Worker; configure it on the deployment, not in a Space
- `APP_ENCRYPTION_KEY` - 应用级密钥（用于加密存储凭据、签名会话与执行授权 token）
- `WORKER_SECRET` - Worker 通信密钥
- `TURN_OBJECT_S3_ACCESS_KEY_ID` / `TURN_OBJECT_S3_SECRET_ACCESS_KEY` - Turn 中间消息 OSS 写入凭证
- `PUBLIC_ASSET_OSS_ACCESS_KEY_ID` / `PUBLIC_ASSET_OSS_SECRET_ACCESS_KEY` - 公开资产 OSS 写入凭证（用于头像和旧客户端附件上传）
- `USER_UPLOAD_S3_ACCESS_KEY_ID` / `USER_UPLOAD_S3_SECRET_ACCESS_KEY` - R2 用户上传凭证（用于聊天附件和 Space 临时上传）
- `LOGTO_M2M_APP_ID` / `LOGTO_M2M_APP_SECRET` - Logto M2M 应用凭证

可选字段：
- `TALESOFAI_BILLING_BASE_URL` / `TALESOFAI_BILLING_BUSINESS_KEY` / `TALESOFAI_BILLING_ADMIN_API_KEY` - Talesofai Billing 插件配置，三项全部非空时启用；任意一项留空时禁用。Prod billing 地址通常是 `https://billing.example.com/v1`。

Billing 启用后，Cohub 使用 `usd_micro_cent` credit type：`1 usd_micro_cent = $0.00000001`，`100_000_000` 单位等于 `$1`。free plan 每月赠送 `$10` 时，billing grant amount 应为 `1_000_000_000`。

同时请确认 `values.yaml` 中已填写：
- `PUBLIC_ASSET_OSS_ENDPOINT` / `PUBLIC_ASSET_OSS_PUBLIC_ENDPOINT` / `PUBLIC_ASSET_OSS_REGION` / `PUBLIC_ASSET_OSS_BUCKET` / `PUBLIC_ASSET_CDN_BASE_URL` / `APP_ASSET_CDN_BASE_URL` (formerly `WORK_ASSET_CDN_BASE_URL`) - 头像、旧附件和 Work asset 配置
- `APP_STANDALONE_HOST_TEMPLATE` - App 独立域名模板，`{id}` 为 App ID（如 `{id}.apps.example.com`）；不配置则不提供独立域名
- `USER_UPLOAD_S3_ENDPOINT` / `USER_UPLOAD_S3_REGION` / `CHAT_ATTACHMENT_S3_BUCKET` / `CHAT_ATTACHMENT_PUBLIC_BASE_URL` / `SPACE_UPLOAD_S3_BUCKET` - R2 用户上传配置；聊天 Bucket 绑定公开域名，Space Bucket 保持私有并为 `uploads/`、`dev/uploads/` 配置 3 天生命周期

部署[可续传上传协议](../../../docs/upload-protocol.md)前，确认 API 与 fs-api 共用 Redis 7+；存储凭据可执行 HEAD 和分片上传的创建、列举分片、合并、取消。两个 R2 Bucket 都要设置 1 天后中止未完成的分片上传，**不要**对已发布的聊天附件设置过期删除。检查所有 Web 客户端来源均可读取 PUT 响应的 `ETag`。

两个 R2 Bucket 都需要为每个 Web 来源配置浏览器直传 CORS：允许 `PUT`，允许 `Content-Type`、`Cache-Control`、`Content-Disposition`、`If-None-Match` 请求头，并暴露 `ETag`。公共文件使用的 OSS Bucket 还需允许 `x-oss-forbid-overwrite` 与 `Content-Length`。聊天附件 Bucket 绑定 `CHAT_ATTACHMENT_PUBLIC_BASE_URL` 对应的 Custom Domain；Space 上传 Bucket 不开放公共访问。

`TURN_OBJECT_CDN_BASE_URL`（Space 文件 CDN，prod 为 `sessions.cohub.live`，dev 为 `sessions.cohub.run`）所在的 Cloudflare zone 需要两条规则，使下载以附件返回，并与预览共用同一份边缘缓存（Free 套餐不支持自定义缓存键，因此改在请求阶段去掉参数）：

- URL Rewrite Rule（Transform Rules → Rewrite URL）：`http.host eq "<CDN 主机>" and http.request.uri.query eq "download=1"` 时将 query 重写为空，缓存查找前即去掉 `?download=1`。
- Response Header Transform Rule：`http.host eq "<CDN 主机>" and any(raw.http.request.uri.args.names[*] == "download")` 时设置 `Content-Disposition: attachment`。需用 `raw.` 字段读取重写前的原始 query。

文件名取自对象路径末段，无需另行指定。

CI 构建还需要配置 `GITEA_NPM_TOKEN` secret。该 token 只在构建期用于读取 `git.talesofai.com/api/packages/talesofai/npm/` 中的私有 npm 包，不是 API 运行时 secret。

### 2. 运行数据库迁移

```bash
# 查看帮助
./run-migration.sh -h

# 使用 values.yaml 中的 IMAGE_TAG 运行迁移
./run-migration.sh

# 使用指定镜像 tag
./run-migration.sh v1.2.3

# 查看迁移状态
./run-migration.sh -s

# 查看迁移日志
./run-migration.sh -l

# 强制重新运行（删除已存在的 job）
./run-migration.sh -f
```

Migration 使用 Drizzle ORM，基于 `apps/api/drizzle/` 目录下的 SQL 文件执行。

### 3. 部署应用

```bash
./deploy.sh
```

## 常用命令

```bash
# 查看 Pod 状态
kubectl get pods -n cohub -l app.kubernetes.io/name=cohub-api

# 查看日志
kubectl logs -n cohub -l app.kubernetes.io/name=cohub-api -f

# 查看 Session Pods
kubectl get pods -n cohub-sessions
```

## Values files

This repository ships `values.example.yaml` only.

```bash
cp values.example.yaml values.yaml
# edit values.yaml for your environment
./deploy.sh
```

Do not commit real `values.yaml` or `secrets.yaml`.
