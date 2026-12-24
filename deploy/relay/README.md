# Machine Relay deployment / 机器 Relay 部署

[Relay Deploy to Cloudflare Workers](../../.github/workflows/relay-deploy-cloudflare.yml) · [Protocol / 协议](../../docs/relay.md)

| Environment | Worker | Relay and port previews | Machine Space previews | API callback | Actions secret |
| --- | --- | --- | --- | --- | --- |
| dev | `cohub-relay-dev` | `relay-dev.cohub.live`, `*-relay-dev.cohub.live` | `preview-dev.cohub.live/m/*` | `https://api-dev.cohub.live` | `RELAY_TOKEN_SECRET_DEV` |
| prod | `cohub-relay` | `relay.cohub.live`, `*-relay.cohub.live` | `preview.cohub.live/m/*` | `https://api.cohub.live` | `RELAY_TOKEN_SECRET_PROD` |

## 首次部署

1. 生成两个独立的随机值（至少 32 字节），以 `RELAY_TOKEN_SECRET_DEV`、`RELAY_TOKEN_SECRET_PROD` 分别添加到本仓库和 [`cohub-deploy`](https://git.talesofai.com/talesofai/cohub-deploy) 的 Actions Secret，两边必须一致：Worker 用本仓库的值，API、FS API、Agent 用 `cohub-deploy` 的值。已有环境使用原值；轮换时两边一起改，再重新运行工作流。不要将密钥写入仓库或命令参数。
2. 复用 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。令牌需允许部署 Workers、管理 Worker Routes、读取 `cohub.live` Zone。表中域名都是 `cohub.live` 的一级子域名，由现有的 `*.cohub.live` 代理记录和通用证书覆盖，无需另配 DNS 或证书。应用 Cookie 请用 host-only，不向预览域名发送。
3. 部署后会检查 `/healthz`、预览域名的 `/m/*`（跳回 `/s/*`）和端口预览域名都已到达 Relay。校验失败时 Worker 可能已发布，但不会修改集群，修好后重新运行。
4. 校验通过后，工作流调用 `cohub-deploy` 的 `relay` 服务，只把 `RELAY_URL`、`RELAY_TOKEN_SECRET`、`RELAY_PREVIEW_HOST` 合并到 API 和 Agent Secret；值有变化时才滚动重启 API、FS API、Agent。同步更新私有 `secrets.yaml`，避免手动部署覆盖。按 [Machines](../../docs/machines.md) 配对前需发布支持机器的 sandboxd 和对应 CLI。

## First deployment

1. Generate two separate random values of at least 32 bytes and add them as `RELAY_TOKEN_SECRET_DEV` and `RELAY_TOKEN_SECRET_PROD` to the Actions secrets of both this repository and [`cohub-deploy`](https://git.talesofai.com/talesofai/cohub-deploy). They must match: the Worker gets this repository's value; API, FS API and Agent get the one in `cohub-deploy`. Reuse the existing value if already provisioned; to rotate, change both and rerun the workflow. Keep secrets out of Git and command arguments.
2. Reuse `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` with Workers deployment, Workers Routes and Zone Read permissions. Every hostname above is one level below `cohub.live`, so the existing proxied `*.cohub.live` record and universal certificate cover it. Use host-only application cookies.
3. After deploying, CI checks `/healthz`, and that `/m/*` on the preview host (it redirects back to `/s/*`) and port preview hostnames reach the relay. If verification fails, the Worker may already be deployed but cluster settings are untouched; correct it and rerun.
4. Once verified, the workflow calls the `relay` service of `cohub-deploy`. It merges only `RELAY_URL`, `RELAY_TOKEN_SECRET` and `RELAY_PREVIEW_HOST` into the API and Agent Secrets, and rolls API, FS API and Agent only when a value changed. Keep private `secrets.yaml` files in sync for future manual deployments. Machine-capable sandboxd and CLI releases are separate.

## CI

Relay changes on `main` → dev. Stable `vX.Y.Z` tags → prod. / Relay 的 `main` 改动发布到开发环境，正式版本标签发布到生产环境。

```bash
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=dev
gh workflow run relay-deploy-cloudflare.yml --ref main -f environment=prod
```
