---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

A local Turn that keeps running through dropped connections no longer stays marked as stopped reporting: after reconnecting, the Runtime reports it as still running, and stopping it from Cohub works.
