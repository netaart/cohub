---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

`client.generations.wait()` and `cohub generate` wait as long as the model itself may run (its `max_wait`) instead of giving up after 30 minutes; `timeoutMs` and `--timeout-ms` still override it. `client.generations.wait()` 与 `cohub generate` 的默认等待时间随模型自身的 `max_wait` 延长，不再固定 30 分钟后放弃；`timeoutMs` 和 `--timeout-ms` 仍可覆盖。
