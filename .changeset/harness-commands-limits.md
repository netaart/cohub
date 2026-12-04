---
"@neta-art/cohub-cli": minor
"@neta-art/cohub": minor
---

Local Harnesses publish their own commands to the composer's `/` menu: Claude Code commands, skills and a few built-ins such as `/usage` and `/context`, Pi prompt templates and skills, Cursor command files, and Codex skills as `$name`. Commands that would change the session behind Cohub are refused before they start. A Claude Code command's output is now its Turn's reply instead of being dropped. Subscription usage windows from Claude Code, Codex and Pi's Claude subscriptions are kept across restarts, shown in the Harness menu and printed by `cohub runtime status`. BYOK providers show their quota windows too (`cohub byok show`).
