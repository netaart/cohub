# Machine Relay deployment / 机器 Relay 部署

[Relay Deploy to Cloudflare Workers](../../.github/workflows/relay-deploy-cloudflare.yml) · [Protocol / 协议](../../docs/relay.md)

| Environment | Worker | Relay and port previews | Machine Space previews | API callback | Actions secret |
| --- | --- | --- | --- | --- | --- |
| dev | `cohub-relay-dev` | `relay-dev.cohub.live`, `*-relay-dev.cohub.live` | `preview-dev.cohub.live/m/*` | `https://api-dev.cohub.live` | `RELAY_TOKEN_SECRET_DEV` |
| prod | `cohub-relay` | `relay.cohub.live`, `*-relay.cohub.live` | `preview.cohub.live/m/*` | `https://api.cohub.live` | `RELAY_TOKEN_SECRET_PROD` |

## 首次部署

1. 在 GitHub Actions 添加上述两个 Secret，分别使用独立的随机值（至少 32 字节）。同一环境的 Worker、API、FS API、Agent 必须使用同一个值。已有环境使用原值，不要重新生成。不要将密钥写入仓库或命令参数。
2. 复用 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。令牌需允许部署 Workers、管理 Worker Routes、读取 `cohub.live` Zone。表中域名都是 `cohub.live` 的一级子域名，由现有的 `*.cohub.live` 代理记录和通用证书覆盖，无需另配 DNS 或证书。应用 Cookie 请用 host-only，不向预览域名发送。
3. 工作流合入 `main` 后，在 Actions 手动运行，先 `dev`，验证后再 `prod`。部署后会检查 `/healthz`、预览域名的 `/m/*`（跳回 `/s/*`）和端口预览域名都已到达 Relay；校验失败时 Worker 可能已发布，但不会修改集群，修好后重新运行。
4. 在相应环境已部署兼容的 API 和 Agent 后，手动勾选 `configure_cluster`。使用现有 `KUBECONFIG_DEV` / `KUBECONFIG_PROD`，只合并 API 和 Agent Secret 的 `RELAY_URL`、`RELAY_TOKEN_SECRET`、`RELAY_PREVIEW_HOST`，并滚动更新 API、FS API、Agent。FS API 复用 API Secret。同步更新私有 `secrets.yaml`，避免手动部署覆盖。此流程不发布后端镜像或 sandboxd；按 [Machines](../../docs/machines.md) 配对前需发布支持机器的 sandboxd 和对应 CLI。

## First deployment

1. Add the two Actions secrets above, using separate random values of at least 32 bytes. Reuse the existing value if already provisioned. Worker, API, FS API and Agent must agree within an environment. Keep secrets out of Git and command arguments.
2. Reuse `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` with Workers deployment, Workers Routes and Zone Read permissions. Every hostname above is one level below `cohub.live`, so the existing proxied `*.cohub.live` record and universal certificate cover it. Use host-only application cookies.
3. Once the workflow is on `main`, run it manually for dev first. CI checks `/healthz`, and that `/m/*` on the preview host (it redirects back to `/s/*`) and port preview hostnames reach the relay. If verification fails, the Worker may already be deployed but cluster settings are untouched; correct it and rerun.
4. After deploying compatible API and Agent images, enable `configure_cluster` manually. It uses `KUBECONFIG_DEV` / `KUBECONFIG_PROD`, merges only the three relay keys (`RELAY_URL`, `RELAY_TOKEN_SECRET`, `RELAY_PREVIEW_HOST`) into API and Agent Secrets, and rolls API, FS API and Agent. FS API shares the API Secret. Keep private `secrets.yaml` files in sync for future manual deployments. Backend images and machine-capable sandboxd and CLI releases are separate.

## CI

Changes on `main` → dev. Stable `vX.Y.Z` tags → prod. Automatic runs update the Worker and routes only. Cluster updates are a manual opt-in. / `main` 相关改动发布到开发环境，正式版本标签发布到生产环境。自动流程只更新 Worker 和路由，不改集群。

```bash
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=dev -f configure_cluster=true
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=prod -f configure_cluster=true
```
