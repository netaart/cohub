---
"@neta-art/cohub-cli": patch
---

Claude Code Turns that a Cohub-run process starts on its own, such as replies after background work and subagent threads, now record the provider and endpoint host of that process, instead of syncing without a provider. Claude Code's provider now also follows the `ANTHROPIC_BASE_URL` in its settings `env`, as its host already did, and Cursor's synced Turns record `cursor` as their provider.
