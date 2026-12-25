---
"@neta-art/cohub": minor
---

Preserve signed Gemini parts and their origin when a caller appends `result.message` or the SSE `done.message` unchanged. Raw completions accept an optional conversation `sessionId`, scoped to the authenticated user and space independently of `promptCacheKey`.
