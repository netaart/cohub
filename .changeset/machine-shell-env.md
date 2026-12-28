---
"@neta-art/cohub-cli": patch
---

Inherit the user's login shell environment and put `cohub` on `PATH` when starting a machine's `sandboxd` service, so commands run on a machine see the same tools and environment variables as a local terminal.
