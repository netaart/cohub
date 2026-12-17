---
"@neta-art/cohub": patch
---

The debugger's `captureRequestBody` and `captureResponseBody` options now also cover WebSocket and EventSource message payloads, so a metadata-only debugger no longer records every streamed message. 调试器的 `captureRequestBody` 与 `captureResponseBody` 现在也控制 WebSocket 和 EventSource 消息内容，只记录元信息时不再逐条记录流式消息。
