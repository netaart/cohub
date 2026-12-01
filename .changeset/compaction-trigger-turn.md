---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

Context compactions are recorded in the Turn that triggered them. Context selection and native session projection now resume from the compaction's retained anchor (`placement.beforeMessageId`), and live streams keep compaction messages in sequence order.
