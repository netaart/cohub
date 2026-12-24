# Cohub API 部署

## Space 封禁

先应用迁移 `0102_space_suspension`，再部署 API、FS API、Gateway、Agent、Task Worker、System Worker 和 Web。确认 System Worker 的 `space.enforce_suspensions` 周期任务正在执行。无管理 API。核对 ID 后在目标环境执行以下参数化语句之一：

```sql
-- $1 = Space UUID
UPDATE v2.spaces SET suspended_at = now() WHERE id = $1 AND suspended_at IS NULL RETURNING id, name, suspended_at;
-- 解封，不重放中止的任务
UPDATE v2.spaces SET suspended_at = NULL WHERE id = $1 AND suspended_at IS NOT NULL RETURNING id, name, suspended_at;
```

新请求读取数据库；Gateway 和 System Worker 每 5 秒检查一次，队列积压及 Pod 退出可能延迟实际停止。保留成员、存储和 Cron 配置，跳过封禁期间的调度。已下载的副本和不受 Cohub 控制的本地进程无法收回。

如果其他 Space 的云端 Sandbox 挂载了被封禁的 Mod，System Worker 通过 `INTERNAL_API_BASE_URL` 调用现有的 Sandbox 恢复流程，重建受影响的运行中 Sandbox。解封后同样重建以恢复挂载。这会中断这些 Sandbox 上的进程，但不删除文件或修改 Mod 配置。

封禁不撤销已发出的 CDN 直链，持有链接的人仍可能直接访问对应资源。

## 目录结构

```
deploy/api/
├── manifests/              # K8s 资源模板
│   ├── configmap.tmpl.yaml
│   ├── deployment.tmpl.yaml
│   ├── service.tmpl.yaml
│   ├── httproute.tmpl.yaml
│   └── migration-job.tmpl.yaml
├── prod/                   # Prod 环境
│   ├── values.yaml
│   ├── secrets.yaml        # 不提交 git
│   ├── rbac.yaml
│   ├── networkpolicy.yaml
│   ├── deploy.sh
│   ├── run-migration.sh
│   └── README.md
└── dev/                    # Dev 环境
    ├── values.yaml
    ├── secrets.yaml        # 不提交 git
    ├── rbac.yaml
    ├── networkpolicy.yaml
    ├── deploy.sh
    ├── run-migration.sh
    └── README.md
```

## 环境差异

| 配置项 | Prod | Dev |
|-------|------|-----|
| Namespace | `cohub` | `cohub-dev` |
| Sessions Namespace | `cohub-sessions` | `cohub-sessions-dev` |
| App Name | `cohub-api` | `cohub-api-dev` |
| Hostname | `api.cohub.live` | `api-dev.cohub.live` |
| ENV | `prod` | `dev` |

## 快速开始

### Prod 环境

```bash
cd deploy/api/prod

# 1. 配置 secrets
cp secrets.template.yaml secrets.yaml
vim secrets.yaml

# 2. 运行迁移
./run-migration.sh

# 3. 部署
./deploy.sh
```

### Dev 环境

```bash
cd deploy/api/dev

# 1. 配置 secrets
vim secrets.yaml

# 2. 运行迁移
./run-migration.sh

# 3. 部署
./deploy.sh
```

## 前置条件

- [ ] `cohub-agent-pvc` PVC 已创建（sessions namespace 中）
- [ ] 镜像已推送到 registry
- [ ] secrets.yaml 已配置
- [ ] CI 已配置 `GITEA_NPM_TOKEN` secret（仅构建期使用，用于读取 `git.talesofai.com/api/packages/talesofai/npm/` 私有 npm 包）

## Sandbox 专用节点池

基础调度配置由 API ConfigMap 的 `SANDBOX_NODE_SELECTOR` 和 `SANDBOX_TOLERATIONS` 提供，预热脚本读取同一份配置。已有 Deployment 中的显式 env 优先于 ConfigMap；迁移时先把现有值写入 ConfigMap，再用 `kubectl set env deployment/<部署名> -n <命名空间> SANDBOX_NODE_SELECTOR- SANDBOX_TOLERATIONS-` 移除显式覆盖。只更新 ConfigMap 时需重启 API 才能加载新值。

对应节点池需要配置同名 label 和 taint。优先在云厂商的节点池配置里设置；临时验证时可以对节点执行：

```bash
kubectl label node <node> cohub.run/workload=sandbox
kubectl taint node <node> cohub.run/workload=sandbox:NoSchedule
```

启用 dev：

```bash
kubectl patch configmap cohub-api-dev-config -n cohub-dev --type=merge \
  -p '{"data":{"SANDBOX_NODE_SELECTOR":"cohub.run/workload=sandbox","SANDBOX_TOLERATIONS":"cohub.run/workload=sandbox:NoSchedule"}}'
kubectl rollout restart deployment/cohub-api-dev -n cohub-dev
kubectl rollout status deployment/cohub-api-dev -n cohub-dev --timeout=300s
```

启用 prod：

```bash
kubectl patch configmap cohub-api-config -n cohub --type=merge \
  -p '{"data":{"SANDBOX_NODE_SELECTOR":"cohub.run/workload=sandbox","SANDBOX_TOLERATIONS":"cohub.run/workload=sandbox:NoSchedule"}}'
kubectl rollout restart deployment/cohub-api -n cohub
kubectl rollout status deployment/cohub-api -n cohub --timeout=300s
```

回滚 dev：

```bash
kubectl patch configmap cohub-api-dev-config -n cohub-dev --type=merge \
  -p '{"data":{"SANDBOX_NODE_SELECTOR":null,"SANDBOX_TOLERATIONS":null}}'
kubectl rollout restart deployment/cohub-api-dev -n cohub-dev
kubectl rollout status deployment/cohub-api-dev -n cohub-dev --timeout=300s
```

回滚 prod：

```bash
kubectl patch configmap cohub-api-config -n cohub --type=merge \
  -p '{"data":{"SANDBOX_NODE_SELECTOR":null,"SANDBOX_TOLERATIONS":null}}'
kubectl rollout restart deployment/cohub-api -n cohub
kubectl rollout status deployment/cohub-api -n cohub --timeout=300s
```

Recover/recreate 会删除旧 Pod 并用当前模板创建新 Pod，因此配置生效后的新 sandbox 或被 recover 的旧 sandbox 会自然落到专用节点池。

如需调整默认节点池（`default`），或把指定用户放到其他节点池并调整 request 比例，在 platform config space 中编辑 `.cohub/sandbox/placements.yaml`，格式见 `docs/sandbox-environments.md` 的 Node pool placement。save checkpoint 后 Worker 发布到 `/configs/platform`，API 自动重新加载，无需重启。Worker 同时将预热所需的调度字段写入 `sandbox-prewarm-targets`，不含用户映射。首次上线前需先应用 `deploy/worker/<环境>/rbac.yaml`，再更新 User Worker 镜像。

## 可选 Billing 配置

API 支持可插拔 Talesofai Billing。`secrets.yaml` 中以下三项全部非空时启用，任意一项留空时自动禁用 billing：

- `TALESOFAI_BILLING_BASE_URL`
- `TALESOFAI_BILLING_BUSINESS_KEY`
- `TALESOFAI_BILLING_ADMIN_API_KEY`

禁用时 API 仍可启动，业务侧会跳过 LLM billing preflight 和 usage record，前端余额入口会隐藏。

可选的 `TALESOFAI_BILLING_WEBHOOK_SECRET` 是 billing 出站 webhook endpoint 的签名密钥（`whsec_...`），只需配置在 API 上。endpoint 指向 `https://<API 域名>/api/billing/webhooks`，只挂个人 billing business，订阅 `order.paid` 与 `subscription.activated`；邀请奖励在被邀请人首次付费时由它触发。未配置时该接口返回 503，billing 会按退避重投约 3 天，因此先建 endpoint、再部署密钥不会丢事件。

可选的 `TALESOFAI_BILLING_SPACE_WALLET_BUSINESS_KEY` 仅启用 Space 钱包，必须与个人 billing business 不同，并在 API、task worker、system worker 中保持一致。未配置或与个人 business 相同时，个人扣费照常，钱包充值关闭。钱包 business 不配置默认套餐，并使用自己的公开一次性充值商品（`meta.appName = "cohub"`、`business / purchased / usd_micro_cent`）。不要通过关闭个人默认套餐来规避免费额度。完整配置、迁移与验收边界见 [`docs/space-wallet.md`](../../docs/space-wallet.md)。

Cohub 当前使用的 credit type 是 `usd_micro_cent`，语义为美元的 micro-cent 最小单位：

- `1 usd_micro_cent = $0.00000001`
- `100_000_000 usd_micro_cent = $1`
- free plan 每月赠送 `$10` 时，billing grant amount 应为 `1_000_000_000`

API 会把余额和透支状态按美元展示给前端，但写入 billing 的 usage amount 使用 `usd_micro_cent` 原始单位。

## Values files

This repository ships `values.example.yaml` only.

```bash
cp values.example.yaml values.yaml
# edit values.yaml for your environment
./deploy.sh
```

Do not commit real `values.yaml` or `secrets.yaml`.

