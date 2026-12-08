---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Space hooks can now run before a prompt is sent: a `session.prompt.submit` hook reads the prompt as JSON on stdin and may rewrite its content, switch its model or thinking level, or block it with exit code 2. The SDK exports `readTurnHooksMeta` and the prompt hook types; a blocked prompt returns `422` with code `prompt_blocked`. The CLI prints one `hooks` line after sending when a hook changed, blocked or failed the prompt, `cohub spaces sessions turns get` shows the prompt as written (`--sent` for what was sent), and session stats include hook runs, time, failures and blocked prompts.
