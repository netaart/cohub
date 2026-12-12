---
"@neta-art/cohub": minor
---

Voice input starts faster. `VoiceInputClient` keeps one authenticated connection across sessions, with a heartbeat that drops dead connections, and `prepare()` connects ahead of time. `start(callbacks)` takes callbacks for that session (`cancel()` the running session before starting another; after `stop()` a new session starts at once while the previous one finishes), and the new `onListening` fires as soon as the microphone is live, while the speech session is still opening. Audio spoken before the service is ready, including after an early `stop()`, is no longer dropped. Each session is tagged with its own `requestId`, so late events from an ended session are ignored. `onLevel` reports the input level.
