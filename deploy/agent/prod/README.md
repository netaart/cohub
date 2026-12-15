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

| values.yaml | 环境变量 | 默认值 | 范围 |
| --- | --- | ---: | --- |
| `agentWorkerConcurrency` | `AGENT_WORKER_CONCURRENCY` | 8 | 每个 Worker 的所有 BullMQ 任务 |
| `agentSpaceConcurrency` | `AGENT_SPACE_CONCURRENCY` | 8 | 同一 Space 同时执行的 Agent 批次 |
| `agentGlobalConcurrency` | `AGENT_GLOBAL_CONCURRENCY` | 128 | 共享 Redis 的全部 Agent 批次 |

后两项可省略，显式设置时使用正整数。每个 Session 保持串行。达到上限时，原任务在 BullMQ 延迟重试，Turn 保持 queued。独立命令、文件操作和恢复任务沿用原调度。

各副本应使用相同配置。配置变更后滚动重启 Agent，确认启动日志 `[AgentWorker] Turn limits`。首次升级时旧版本已在执行的批次不计入新配额，待旧 Pod 排空后再核验上限。通过追踪事件 `agent.capacity.deferred` 的 `scope` 区分 Space 和全局排队。

## Values files

This repository ships `values.example.yaml` only.

```bash
cp values.example.yaml values.yaml
# edit values.yaml for your environment
./deploy.sh
```

Do not commit real `values.yaml` or `secrets.yaml`.

