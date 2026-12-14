---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": patch
---

Session turn pages carry the caller's `access` to that session, share overrides included. Shared Chats grant only `guest` or `null`, so `sessionAccess.set` and `cohub spaces sessions access set --anonymous` accept only those.
