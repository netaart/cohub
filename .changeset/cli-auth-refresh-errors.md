---
"@neta-art/cohub-cli": patch
---

`cohub auth` explains failed sign-ins: refresh errors show Logto's reason and keep the stored login, API 401s suggest `cohub auth login`, and only a rejected refresh token signs you out. `auth login` and `whoami` flag a stored login shadowed by `COHUB_EXECUTION_TOKEN` (`storedLoginShadowed`).
