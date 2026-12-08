---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Local harness Turns now record their model requests: each call's start, end, time to first token, model and, where the harness reports it per call, token usage. Session statistics show model time for Turns that Cohub runs in Claude Code, WorkBuddy, Codex, Pi, Cursor and Antigravity, and for Claude Code, WorkBuddy, Codex and Pi Turns synced from their session files, instead of counting it all as other time. A request starts when the harness begins waiting on the model, so prompt processing counts as model time. Turns without request timing, such as earlier Turns, show their time as "Model + other". Local Pi Turns also record tool time. `cohub spaces sessions stats` lists tool time and that combined time. The SDK exports `RequestMetric` and `TURN_MAX_REQUESTS`, and `turn.end` events and native Turn completions carry `requests`.
