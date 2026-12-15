# Agent Prod 部署

## 目录结构

```text
prod/
├── values.yaml
├── secrets.template.yaml
└── deploy.sh
```

## 部署步骤

```bash
cd deploy/agent/prod
cp secrets.template.yaml secrets.yaml
vim secrets.yaml
./deploy.sh
```

## 说明

- Agent 作为控制面独立部署
- 默认 Service 名称：`cohub-agent`
- Agent 作为 WebSocket 客户端主动连接各 Space 的 Sandbox
- 当前脚本会渲染并应用：
  - `configmap.tmpl.yaml`
  - `service.tmpl.yaml`
  - `deployment.tmpl.yaml`

## Agent 执行并发

**默认不启用 Space 或全局限制。** 在 Platform Config Space 编辑 `.cohub/agent/concurrency.yaml`，保存 checkpoint 后发布到 `/configs/platform/.cohub/agent/concurrency.yaml`。每个 Agent Worker 在启动时读取，随后每 5 秒重新检查，无需重启。以下数值仅供示例。

```yaml
perSpace: 8
global: 192
```

- `perSpace` 限制同一 Space 同时执行的 Agent 批次，`global` 限制共享 Redis 的所有 Worker 同时执行的 Agent 批次。只写一项时另一项不限。独立命令、文件操作和结果恢复不占名额。
- 删除文件、清空文件、注释掉所有设置或写入 `{}` 并保存 checkpoint 可关闭两项限制。值须为正整数。未知字段、格式错误或非法值会阻止本次 Platform Config 发布，checkpoint 仍保存并返回 `publishWarnings`。修正配置后重新保存。用户空间配置无法覆盖这两项。
- 先升级发布配置的 Worker、API 和 Agent，再启用限制。不要直接覆盖发布目录中的文件：绕过校验时，旧进程可回退到缓存，但冷启动时没有有效配置则不限。
- 两项均未启用时跳过配额登记。首次开启时，已在执行的批次不会补登记。调低上限不打断执行中的任务，等待中的任务在下次重试时检查最新配置。查看各副本的 `[AgentWorker] Turn limits` 日志确认生效值，追踪事件 `agent.capacity.deferred` 的 `scope` 标明哪一层触发排队。
- 每个 Worker 仍按 `AGENT_WORKER_CONCURRENCY` 消费混合队列。达到任一上限时，消息保持 queued，BullMQ 将原任务转入 delayed 并释放 Worker 槽。按 active 和 waiting 扩缩容时，延迟期间不计入积压。到期重试时可能短暂计入。

## Values files

This repository ships `values.example.yaml` only.

```bash
cp values.example.yaml values.yaml
# edit values.yaml for your environment
./deploy.sh
```

Do not commit real `values.yaml` or `secrets.yaml`.

