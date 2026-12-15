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

在 Platform Config Space 编辑 `.cohub/agent/concurrency.yaml`，保存 checkpoint 后发布到 `/configs/platform/.cohub/agent/concurrency.yaml`。仅修改工作区不会生效。每个 Agent Worker 启动时读取一次，随后每 5 秒重新检查，调整文件无需重启。

```yaml
perSpace: 8
global: 192
```

- `perSpace` 限制同一 Space 同时执行的 Agent 批次，`global` 限制共享 Redis 的所有 Worker 同时执行的 Agent 批次。独立命令、文件操作和结果恢复不占名额。
- 两项可分别设置，值为正整数。缺省项或文件删除时采用下表的部署配置。格式错误、未知字段和非法值会使整份配置失效，各进程继续使用最近一次有效配置，冷启动时回退到部署配置。用户空间配置无法覆盖这两项。
- 降低上限时已有批次继续执行。达到任一上限时，消息保持 queued，原任务在 BullMQ 延迟重试。提高上限后，等待中的任务在下一次重试时重新检查名额。
- 各副本应使用相同部署配置。首次升级时旧版本已在执行的批次不计入新配额，待旧 Pod 排空后再核验。查看各副本的 `[AgentWorker] Turn limits` 日志确认生效值，追踪事件 `agent.capacity.deferred` 的 `scope` 标明哪一层触发排队。

| values.yaml | 环境变量 | 默认值 | 范围 |
| --- | --- | ---: | --- |
| `agentSpaceConcurrency` | `AGENT_SPACE_CONCURRENCY` | 8 | `perSpace` 兜底 |
| `agentGlobalConcurrency` | `AGENT_GLOBAL_CONCURRENCY` | 192 | `global` 兜底 |
| `agentWorkerConcurrency` | `AGENT_WORKER_CONCURRENCY` | 8 | 每个 Worker 的所有 BullMQ 任务，只能通过部署配置调整 |

## Values files

This repository ships `values.example.yaml` only.

```bash
cp values.example.yaml values.yaml
# edit values.yaml for your environment
./deploy.sh
```

Do not commit real `values.yaml` or `secrets.yaml`.

