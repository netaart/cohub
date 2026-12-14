---
"@neta-art/cohub": patch
---

Recover realtime subscriptions after stalled WebSockets and transient authentication failures. Call `client.resumeRealtime()` when the app returns to the foreground to probe the connection or skip reconnect backoff.
