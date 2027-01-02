---
"@neta-art/cohub": major
"@neta-art/cohub-cli": major
---

Sandbox hibernation no longer accepts `never` on Space creation or update. Set `autoDestroy` to `{ mode: "idle", ttlSeconds }` or use `--idle-ttl <seconds>` instead. Existing Spaces keep `never` until you set an idle timeout. Omit `autoDestroy` when updating other settings.
