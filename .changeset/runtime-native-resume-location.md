---
"@neta-art/cohub-cli": patch
---

A Turn no longer fails with "No conversation found" when its native session file moved out of the harness's reach, such as after a `CLAUDE_CONFIG_DIR` switch; it is restored from the archive or saved history instead.
