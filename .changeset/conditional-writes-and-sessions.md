---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

Prevent overwrites with `space.files.write({ ..., exclusive: true })` or `cohub spaces files write --exclusive`. Prevent duplicate sessions with `space.sessions.create({ creationKey })` or `cohub spaces sessions create --creation-key`. Both return 409 on conflict.
