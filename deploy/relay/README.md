# Machine Relay deployment / 机器 Relay 部署

[Relay Deploy to Cloudflare Workers](../../.github/workflows/relay-deploy-cloudflare.yml) · [Protocol / 协议](../../docs/relay.md)

| Environment | Worker | Relay and port previews | Machine Space previews | API callback | Actions secret |
| --- | --- | --- | --- | --- | --- |
| dev | `cohub-relay-dev` | `relay-dev.cohub.live`, `*.relay-dev.cohub.live` | `preview-dev.cohub.live/m/*` | `https://api-dev.cohub.live` | `RELAY_TOKEN_SECRET_DEV` |
| prod | `cohub-relay` | `relay.cohub.live`, `*.relay.cohub.live` | `preview.cohub.live/m/*` | `https://api.cohub.live` | `RELAY_TOKEN_SECRET_PROD` |

## 首次部署

1. 在 GitHub Actions 添加上述两个 Secret，分别使用独立的随机值（至少 32 字节）。同一环境的 Worker、API、FS API、Agent 必须使用同一个值。已有环境使用原值，不要重新生成。不要将密钥写入仓库或命令参数。
2. 复用 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。令牌需允许部署 Workers、管理 Worker Routes、读取 `cohub.live` Zone。自动创建 DNS 还需要 DNS Edit 权限。为表中域名配置代理和边缘证书：`*.cohub.live` **不覆盖** `*.relay.cohub.live` 和 `*.relay-dev.cohub.live`。端口预览需另有覆盖这些通配名称的证书，CI 不会订购证书；HTML 预览沿用 `preview.cohub.live`，不受影响。应用 Cookie 请用 host-only，不向预览域名发送。
3. 工作流合入 `main` 后，在 Actions 手动运行，先 `dev`，验证后再 `prod`。`setup_dns` 只创建缺失的代理记录（指向保留地址 `192.0.2.1`，实际请求由 Worker 接收），不覆盖已有记录。已配置 DNS 则不用勾选。部署后会检查 `/healthz`，以及预览域名的 `/m/*` 已到达 Relay（跳回 `/s/*`）；校验失败时 Worker 可能已发布，但不会修改集群，修好后重新运行。端口预览的通配域名不可用时只给出警告。
4. 在相应环境已部署兼容的 API 和 Agent 后，手动勾选 `configure_cluster`。使用现有 `KUBECONFIG_DEV` / `KUBECONFIG_PROD`，只合并 API 和 Agent Secret 的 `RELAY_URL`、`RELAY_TOKEN_SECRET`、`RELAY_PREVIEW_HOST`，并滚动更新 API、FS API、Agent。FS API 复用 API Secret。同步更新私有 `secrets.yaml`，避免手动部署覆盖。此流程不发布后端镜像或 sandboxd；按 [Machines](../../docs/machines.md) 配对前需发布支持机器的 sandboxd 和对应 CLI。

## First deployment

1. Add the two Actions secrets above, using separate random values of at least 32 bytes. Reuse the existing value if already provisioned. Worker, API, FS API and Agent must agree within an environment. Keep secrets out of Git and command arguments.
2. Reuse `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` with Workers deployment, Workers Routes and Zone Read permissions. DNS automation also needs DNS Edit. Ensure proxied DNS and edge TLS for both hostnames in each row. `*.cohub.live` does **not** cover the nested wildcards, which only port previews need; HTML previews stay on the existing preview host. CI does not purchase certificates. Use host-only application cookies.
3. Once the workflow is on `main`, run it manually for dev first. `setup_dns` creates only missing proxied records (reserved origin `192.0.2.1`, served by Worker routes). Skip if DNS is already managed. CI checks HTTPS on `/healthz` and that `/m/*` on the preview host reaches the relay (it redirects back to `/s/*`). If verification fails, the Worker may already be deployed but cluster settings are untouched; correct it and rerun. Unavailable port preview hostnames only raise a warning.
4. After deploying compatible API and Agent images, enable `configure_cluster` manually. It uses `KUBECONFIG_DEV` / `KUBECONFIG_PROD`, merges only the three relay keys (`RELAY_URL`, `RELAY_TOKEN_SECRET`, `RELAY_PREVIEW_HOST`) into API and Agent Secrets, and rolls API, FS API and Agent. FS API shares the API Secret. Keep private `secrets.yaml` files in sync for future manual deployments. Backend images and machine-capable sandboxd and CLI releases are separate.

## CI

Changes on `main` → dev. Stable `vX.Y.Z` tags → prod. Automatic runs update the Worker and routes only. DNS and cluster updates are manual opt-ins. / `main` 相关改动发布到开发环境，正式版本标签发布到生产环境。自动流程只更新 Worker 和路由，不改 DNS 或集群。

```bash
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=dev -f setup_dns=true -f configure_cluster=true
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=prod -f setup_dns=true -f configure_cluster=true
```
