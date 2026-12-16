---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

A reply's stats now include the media it generated, through `cohub generate`, a tool or read-aloud: per model with category, request count and cost, failures, and the time spent waiting on them. Model cost stays separate. Session stats count read-aloud and add `generationFailures`; `cohub spaces sessions stats` shows media generations and failures. A terminal Pi or shared Codex now links its generations to the current Turn. 回复的统计现在包含它发起的多模态生成：按模型与类型列出请求数和费用、失败数，以及等待生成的时间；模型费用仍单独显示。
